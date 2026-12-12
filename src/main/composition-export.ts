/** Pure Node timeline export entry point shared by Electron and the MCP server. */
import { promises as fs } from "node:fs";
import type { TimelineCompositionOverlay } from "./overlay-filters";
import { createClipPlacement } from "../shared/editor-domain/tracks";
import { retimeKeyframeTrack, type TextMotion } from "./keyframe-expression";
import { getKeyframeTrack, keyframeProperties } from "../shared/editor-domain/keyframes";
import path from "node:path";
import { exportTimelineComposition, mediaHasAudio, probeMediaDurationMs, probeMediaSize } from "./ffmpeg";
import { planExportLayout } from "./export-layout";
import type { TimelineCompositionLayout } from "./layout-filters";
import type { TimelineCompositionClick, TimelineCompositionRedaction } from "./ffmpeg";
import type { ClickStyle } from "./click-raster";

type TimelineCompositionJobClicks = { style: ClickStyle; items: TimelineCompositionClick[] } | null;
import { findVideoClipAt } from "./redaction-tracking";
import type {
  ExportProcessControl,
  TimelineCompositionAudioSegment,
  TimelineCompositionAudioTreatment,
  TimelineCompositionColor,
  TimelineCompositionVideoSegment
} from "./ffmpeg";
import { findTimelineAudibleRanges } from "./timeline-silence";
import { getNoiseFloorDb } from "./noise-floor";
import {
  writeSubtitleSidecar,
  writeTemporarySubtitleSidecar,
  writeTemporarySubtitleTracks
} from "./subtitle-export";
import type { TemporarySubtitleTracks } from "./subtitle-export";
import { resolveContainedProjectPath } from "./project-containment";
import type {
  EditorProjectStateFile,
  ExportFrameRate,
  ExportQuality,
  ExportResolution,
  ExportShape,
  ExportSubtitleMode,
  ExportVideoFormat,
  ExportVideoRequest,
  ExportVideoResult,
  ProjectFile
} from "../shared/types";
import {
  defaultVoiceCleanup,
  getColorStages,
  getEffectiveColor,
  getDuckRanges,
  getNoiseReductionDb,
  isVoiceItem,
  formatChapterList,
  getChapters,
  getEffectiveAudioLevel,
  getStepNumbers,
  validateClipTransitions,
  getLanguageName,
  getScreenItemId,
  getShortcutPill,
  getSubtitlesInLanguage,
  getTimelineClicks,
  getTimelineShortcuts,
  getCanvasLayout,
  getFramingOffsets,
  getFramingWindow
} from "../shared/editor-domain";
import { readPointerRecording } from "./pointer-recorder";
import type { Chapter, TimelineSegment, TimeRange } from "../shared/editor-domain";
import { formatSupportsChapters } from "./ffmpeg";
import type { TextOverlay } from "../shared/editor-domain";

export async function exportEditorProjectToPath(input: {
  rootPath: string;
  project: ProjectFile;
  document: EditorProjectStateFile;
  outputPath: string;
  format: ExportVideoFormat;
  resolution: ExportResolution;
  frameRate?: ExportFrameRate;
  quality?: ExportQuality;
  shape?: ExportShape;
  subtitleMode?: ExportSubtitleMode;
  /** The language burned in; defaults to the one the preview shows. */
  subtitleLanguage?: string | null;
  trimStart?: number;
  trimEnd?: number | null;
  /** Write chapters into the file; on by default when the project has any. */
  chapters?: boolean;
  /** Save the YouTube chapter list next to the export. */
  chaptersText?: boolean;
  control?: ExportProcessControl;
}): Promise<ExportVideoResult> {
  validateClipTransitions(
    input.document.state.timelineSegments,
    input.document.state.transitions ?? []
  );
  const sourceById = collectTimelineSources(input.rootPath, input.project, input.document);
  const projectId = input.project.id;

  const treat = await planAudioCleanup(input);
  const videoSegments: TimelineCompositionVideoSegment[] = [];
  const audioSegments: TimelineCompositionAudioSegment[] = [];
  const overlaySegments: Array<{ segment: (typeof input.document.state.timelineSegments)[number]; path: string; kind: "video" | "image" }> = [];
  for (const segment of input.document.state.timelineSegments) {
    const source = sourceById.get(segment.itemId);
    if (!source) throw new Error(`Timeline media "${segment.itemId}" is unavailable.`);
    const level = getEffectiveAudioLevel(
      input.document.state.audioLevels,
      segment.itemId,
      segment.track === "audio" ? segment.lane : null
    );
    const volume = level.muted
      ? 0
      : Math.max(0, level.volume / 100) * input.document.state.masterVolume / 100;
    if (segment.track === "overlay") {
      if (source.kind === "audio") throw new Error(`Audio item "${segment.itemId}" cannot appear on a video track.`);
      overlaySegments.push({ segment, path: source.path, kind: source.kind });
      continue;
    }
    if (segment.track === "video") {
      if (source.kind === "audio") throw new Error(`Audio item "${segment.itemId}" cannot appear on the video track.`);
      videoSegments.push({
        id: segment.id, path: source.path, kind: source.kind, start: segment.start, end: segment.end,
        sourceStart: segment.sourceStart, volume,
        hasAudio: source.kind === "video" && await mediaHasAudio(source.path),
        treatment: treat.segment(segment),
        color: source.kind === "video" ? getExportColor(input.rootPath, input.document.state, segment) : undefined
      });
    } else {
      audioSegments.push({
        path: source.path, start: segment.start, end: segment.end, sourceStart: segment.sourceStart, volume,
        treatment: treat.segment(segment)
      });
    }
  }

  const stateRange = input.document.state.trimRange;
  const trimStart = input.trimStart ?? stateRange.start;
  const trimEnd = input.trimEnd ?? (stateRange.end > trimStart ? stateRange.end : null);
  const timelineEnd = input.document.state.timelineSegments.reduce(
    (maximum, segment) => Math.max(maximum, segment.end),
    0
  );
  const effectiveTrimEnd = trimEnd ?? timelineEnd;
  // Audio has no picture to burn captions into; GIFs and audio carry no subtitle tracks.
  const requestedSubtitleMode = input.subtitleMode ?? "burn-in";
  const subtitleMode: ExportSubtitleMode = input.format === "mp3" && requestedSubtitleMode === "burn-in"
    ? "none"
    : (input.format === "mp3" || input.format === "gif") && requestedSubtitleMode === "tracks"
      ? "sidecar"
      : requestedSubtitleMode;
  const translations = input.document.state.subtitleTranslations ?? [];
  const subtitlesIn = (language: string | null) => retimeSubtitlesForSpeed(
    getSubtitlesInLanguage(input.document.state.subtitles, translations, language),
    input.document.state.speedEffects,
    trimStart,
    effectiveTrimEnd
  );
  const requestedLanguage = input.subtitleLanguage !== undefined
    ? input.subtitleLanguage
    : input.document.state.subtitleShownLanguage ?? null;
  const burnLanguage = translations.some((item) => item.language === requestedLanguage) ? requestedLanguage : null;
  const exportSubtitles = subtitlesIn(subtitleMode === "burn-in" ? burnLanguage : null);
  const keyframes = input.document.state.keyframes ?? [];
  const exportTextOverlays = retimeTextOverlaysForSpeed(
    input.document.state.textOverlays ?? [],
    input.document.state.speedEffects,
    trimStart,
    effectiveTrimEnd
  ).map((overlay) => {
    const target = `text:${overlay.id}` as const;
    if (!keyframes.some((key) => key.target === target)) return overlay;
    const mapTime = (time: number) => mapTimelineTimeThroughSpeed(time, input.document.state.speedEffects, trimStart, effectiveTrimEnd);
    const motion: TextMotion = {};
    for (const property of keyframeProperties) {
      const track = getKeyframeTrack(keyframes, target, property);
      if (track.length > 0) motion[property] = retimeKeyframeTrack(track, trimStart, effectiveTrimEnd, mapTime);
    }
    return { ...overlay, motion };
  });
  // Steps are numbered over the whole timeline, before the trim drops any.
  const stepNumbers = getStepNumbers(input.document.state.shapeOverlays ?? []);
  const exportShapes = input.format === "mp3" ? [] : retimeTextOverlaysForSpeed(
    (input.document.state.shapeOverlays ?? []).map((shape) => ({ ...shape, stepNumber: stepNumbers.get(shape.id) })),
    input.document.state.speedEffects,
    trimStart,
    effectiveTrimEnd
  );
  // Recorded clicks and shortcuts, as the Cursor tool shows them.
  const cursor = input.format === "mp3" ? null : input.document.state.cursor ?? null;
  const pointer = cursor && (cursor.clickEffect !== "off" || cursor.showShortcuts)
    ? await readPointerRecording(input.rootPath)
    : null;
  const screenItemId = getScreenItemId(projectId);
  let clicks: TimelineCompositionJobClicks = null;
  if (pointer && cursor && cursor.clickEffect !== "off") {
    const screenSource = sourceById.get(screenItemId);
    const size = screenSource ? await probeMediaSize(screenSource.path).catch(() => null) : null;
    const items = getTimelineClicks(input.document.state.timelineSegments, pointer, screenItemId)
      .filter((click) => click.time >= trimStart && click.time < effectiveTrimEnd)
      .map((click) => ({ time: click.time, x: click.x, y: click.y, pictureAspect: size ? size.width / size.height : null }));
    clicks = items.length > 0 ? { style: { effect: cursor.clickEffect, color: cursor.clickColor }, items } : null;
  }
  const shortcutPills = pointer && cursor?.showShortcuts
    ? retimeTextOverlaysForSpeed(
      getTimelineShortcuts(input.document.state.timelineSegments, pointer, screenItemId).map(getShortcutPill),
      input.document.state.speedEffects,
      trimStart,
      effectiveTrimEnd
    )
    : [];
  // A 9:16, 1:1 or 4:5 export fills the frame with that shape's crop, unless its layout fits the picture.
  const shapeLayout = input.shape && input.format !== "mp3" ? getCanvasLayout(input.document.state.canvas, input.shape) : null;
  const framing = shapeLayout && input.shape && shapeLayout.screen !== "fit"
    ? {
      window: getFramingWindow(input.shape),
      smoothing: shapeLayout.smoothing,
      points: getFramingOffsets(shapeLayout, input.shape)
        .map((point) => ({
          time: shapeLayout.points.length === 0
            ? 0
            : mapTimelineTimeThroughSpeed(point.time, input.document.state.speedEffects, trimStart, effectiveTrimEnd),
          value: point.value
        }))
        // Points before the trim collapse onto 0; keep the last of them.
        .filter((point, index, all) => index === all.length - 1 || all[index + 1].time > point.time)
    }
    : null;
  const exportChapters = retimeChaptersForSpeed(
    getChapters(input.document.state.markers, timelineEnd),
    input.document.state.speedEffects,
    trimStart,
    effectiveTrimEnd
  );
  const embedChapters = (input.chapters ?? true) && formatSupportsChapters(input.format) && exportChapters.length > 0;
  // Audio has no picture for the lower third or watermark.
  const lowerThirdState = input.document.state.lowerThird;
  const [lowerThird] = lowerThirdState && input.format !== "mp3"
    ? retimeTextOverlaysForSpeed([lowerThirdState], input.document.state.speedEffects, trimStart, effectiveTrimEnd)
    : [];
  // Hidden areas stay in timeline time; their boxes go through the
  // letterboxing of the clip under each area's start.
  const redactions: TimelineCompositionRedaction[] = [];
  if (input.format !== "mp3") {
    const aspectByPath = new Map<string, number | null>();
    for (const redaction of input.document.state.redactions ?? []) {
      if (redaction.enabled === false) continue;
      const clip = findVideoClipAt(input.document.state.timelineSegments, redaction.start);
      const clipSource = clip ? sourceById.get(clip.itemId) : undefined;
      let aspect: number | null = null;
      if (clipSource) {
        if (!aspectByPath.has(clipSource.path)) {
          const size = await probeMediaSize(clipSource.path).catch(() => null);
          aspectByPath.set(clipSource.path, size ? size.width / size.height : null);
        }
        aspect = aspectByPath.get(clipSource.path) ?? null;
      }
      redactions.push({
        start: redaction.start,
        end: redaction.end,
        x: redaction.x,
        y: redaction.y,
        width: redaction.width,
        height: redaction.height,
        style: redaction.style,
        strength: redaction.strength,
        track: redaction.follow ? redaction.track ?? null : null,
        pictureAspect: aspect
      });
    }
  }
  // The watermark needs its image to still be in the project.
  const watermarkState = input.document.state.watermark;
  const watermarkSource = watermarkState ? sourceById.get(watermarkState.importId) : undefined;
  const watermark = watermarkState && watermarkSource?.kind === "image" && input.format !== "mp3"
    ? { path: watermarkSource.path, corner: watermarkState.corner, opacity: watermarkState.opacity, size: watermarkState.size }
    : undefined;
  const subtitleRequest = (subtitles: Array<{ start: number; end: number; text: string }>): ExportVideoRequest => ({
    source: { kind: "project", projectId }, format: input.format, resolution: input.resolution,
    trimStart: 0, trimEnd: null, volume: 1, audioLevels: {}, backgroundAudioImportIds: [],
    subtitles,
    subtitleMode
  });
  const temporarySubtitles = subtitleMode === "burn-in"
    ? await writeTemporarySubtitleSidecar(subtitleRequest(exportSubtitles))
    : null;
  const subtitlePath = subtitleMode === "burn-in" ? temporarySubtitles?.path ?? null : null;
  // Separate files: the original as name.srt, each translation as name.<code>.srt.
  const sidecarPaths: string[] = [];
  let subtitleTracks: TemporarySubtitleTracks | null = null;
  const removeSidecars = () => Promise.all(sidecarPaths.map((file) => fs.rm(file, { force: true }).catch(() => undefined)));
  try {
    if (subtitleMode === "sidecar") {
      const original = await writeSubtitleSidecar(input.outputPath, subtitleRequest(exportSubtitles));
      if (original) sidecarPaths.push(original);
      for (const translation of translations) {
        const written = await writeSubtitleSidecar(input.outputPath, subtitleRequest(subtitlesIn(translation.language)), translation.language);
        if (written) sidecarPaths.push(written);
      }
    } else if (subtitleMode === "tracks") {
      subtitleTracks = await writeTemporarySubtitleTracks([
        { language: input.document.state.subtitleLanguage, title: getLanguageName(input.document.state.subtitleLanguage) ?? "Original", request: subtitleRequest(exportSubtitles) },
        ...translations.map((translation) => ({ language: translation.language, title: translation.name, request: subtitleRequest(subtitlesIn(translation.language)) }))
      ]);
    }
  } catch (error) {
    await temporarySubtitles?.cleanup().catch(() => undefined);
    await removeSidecars();
    throw error;
  }
  // Video 2 and above: each clip's part inside the export range, on the output clock.
  const hiddenLanes = new Set((input.document.state.videoTracks ?? []).filter((track) => track.hidden).map((track) => track.lane));
  const collectOverlays = async (): Promise<TimelineCompositionOverlay[]> => {
    if (input.format === "mp3") return [];
    const mapTime = (time: number) => mapTimelineTimeThroughSpeed(time, input.document.state.speedEffects, trimStart, effectiveTrimEnd);
    const overlays: TimelineCompositionOverlay[] = [];
    for (const { segment, path: filePath, kind } of [...overlaySegments].sort((a, b) => a.segment.lane - b.segment.lane || a.segment.start - b.segment.start)) {
      if (hiddenLanes.has(segment.lane)) continue;
      const from = Math.max(trimStart, segment.start);
      const to = Math.min(effectiveTrimEnd, segment.end);
      if (to - from < 0.05) continue;
      const placement = segment.placement ?? createClipPlacement(kind);
      const size = placement.fit === "contain" ? await probeMediaSize(filePath).catch(() => null) : null;
      overlays.push({
        path: filePath, kind, start: mapTime(from), end: mapTime(to),
        sourceStart: segment.sourceStart + (from - segment.start),
        placement, sourceAspect: size ? size.width / size.height : null
      });
    }
    return overlays;
  };
  // The layout the preview shows: background, screen frame and camera.
  const planLayout = async (): Promise<TimelineCompositionLayout | null> => {
    if (input.format === "mp3") return null;
    const state = input.document.state;
    const screenSource = sourceById.get(screenItemId);
    const screenSize = screenSource ? await probeMediaSize(screenSource.path).catch(() => null) : null;
    const cameraTrack = input.project.tracks.camera;
    const cameraPath = cameraTrack ? resolveContainedProjectPath(input.rootPath, cameraTrack.path) : null;
    const cameraExists = cameraPath ? await fs.stat(cameraPath).then((stat) => stat.size > 0, () => false) : false;
    const cameraMs = cameraPath && cameraExists ? await probeMediaDurationMs(cameraPath).catch(() => null) : null;
    const custom = state.customBackgroundImportId ? sourceById.get(state.customBackgroundImportId) : undefined;
    return planExportLayout({
      state,
      shape: input.shape,
      screenAspect: screenSize ? screenSize.width / screenSize.height : null,
      screenItemId,
      customBackgroundPath: custom?.kind === "image" ? custom.path : null,
      camera: cameraPath && cameraExists ? { path: cameraPath, duration: cameraMs !== null ? cameraMs / 1000 : null } : null,
      trimStart,
      trimEnd: effectiveTrimEnd,
      mapTime: (time) => mapTimelineTimeThroughSpeed(time, state.speedEffects, trimStart, effectiveTrimEnd)
    });
  };
  let bytesWritten: number;
  let exportCompleted = false;
  try {
    bytesWritten = await exportTimelineComposition({
      layout: await planLayout(),
      videoSegments, audioSegments, outputPath: input.outputPath, format: input.format,
      resolution: input.resolution, trimStart, trimEnd,
      frameRate: input.frameRate, quality: input.quality, shape: input.shape,
      subtitlePath: subtitleMode === "burn-in" ? subtitlePath : null,
      subtitleTracks: subtitleTracks?.tracks,
      transitions: input.document.state.transitions ?? [],
      zoomEffects: input.document.state.zoomEffects,
      speedEffects: input.document.state.speedEffects,
      loudnessTarget: treat.loudnessTarget,
      ducking: treat.ducking,
      overlays: await collectOverlays(),
      textOverlays: exportTextOverlays,
      shapes: [...exportShapes, ...shortcutPills],
      clicks,
      framing,
      chapters: embedChapters ? exportChapters : undefined,
      watermark,
      lowerThird,
      redactions
    }, input.control);
    exportCompleted = true;
  } finally {
    await temporarySubtitles?.cleanup().catch(() => undefined);
    await subtitleTracks?.cleanup().catch(() => undefined);
    if (!exportCompleted) await removeSidecars();
  }
  const chaptersPath = input.chaptersText && exportChapters.length > 0
    ? await writeChapterList(input.outputPath, exportChapters)
    : null;
  return {
    path: input.outputPath,
    bytesWritten,
    subtitlePath: subtitleMode === "sidecar" ? sidecarPaths[0] ?? null : null,
    chaptersPath
  };
}

/** Chapters in the exported file's time: clipped to the export range and sped up with it. */
export function retimeChaptersForSpeed(
  chapters: Chapter[],
  effects: Array<{ start: number; end: number; rate: 1 | 2 | 3 | 4 | 5 }>,
  trimStart: number,
  trimEnd: number
): Chapter[] {
  return chapters
    .filter((chapter) => chapter.end > trimStart && chapter.start < trimEnd)
    .map((chapter) => ({
      start: mapTimelineTimeThroughSpeed(Math.max(trimStart, chapter.start), effects, trimStart, trimEnd),
      end: mapTimelineTimeThroughSpeed(Math.min(trimEnd, chapter.end), effects, trimStart, trimEnd),
      title: chapter.title
    }))
    .filter((chapter) => chapter.end - chapter.start >= 0.5);
}

/** "<video name> chapters.txt" beside the export, never replacing another file. */
async function writeChapterList(outputPath: string, chapters: Chapter[]): Promise<string> {
  const parsed = path.parse(outputPath);
  let candidate = path.join(parsed.dir, `${parsed.name} chapters.txt`);
  for (let copy = 2; await fs.stat(candidate).then(() => true, () => false); copy += 1) {
    candidate = path.join(parsed.dir, `${parsed.name} chapters (${copy}).txt`);
  }
  await fs.writeFile(candidate, `${formatChapterList(chapters)}\n`, "utf8");
  return candidate;
}

export function retimeTextOverlaysForSpeed<T extends Pick<TextOverlay, "start" | "end">>(
  overlays: T[],
  effects: Array<{ start: number; end: number; rate: 1 | 2 | 3 | 4 | 5 }>,
  trimStart: number,
  trimEnd: number
): T[] {
  return overlays
    .filter((overlay) => overlay.end > trimStart && overlay.start < trimEnd)
    .map((overlay) => ({
      ...overlay,
      start: mapTimelineTimeThroughSpeed(Math.max(trimStart, overlay.start), effects, trimStart, trimEnd),
      end: mapTimelineTimeThroughSpeed(Math.min(trimEnd, overlay.end), effects, trimStart, trimEnd)
    }))
    .filter((overlay) => overlay.end - overlay.start >= 0.01);
}

export function retimeSubtitlesForSpeed(
  subtitles: Array<{ start: number; end: number; text: string }>,
  effects: Array<{ start: number; end: number; rate: 1 | 2 | 3 | 4 | 5 }>,
  trimStart: number,
  trimEnd: number
): Array<{ start: number; end: number; text: string }> {
  return subtitles
    .filter((subtitle) => subtitle.end > trimStart && subtitle.start < trimEnd)
    .map((subtitle) => ({
      start: mapTimelineTimeThroughSpeed(Math.max(trimStart, subtitle.start), effects, trimStart, trimEnd),
      end: mapTimelineTimeThroughSpeed(Math.min(trimEnd, subtitle.end), effects, trimStart, trimEnd),
      text: subtitle.text
    }))
    .filter((subtitle) => subtitle.end - subtitle.start >= 0.01);
}

/** Convert a source-timeline timestamp to exported wall time. */
export function mapTimelineTimeThroughSpeed(
  value: number,
  effects: Array<{ start: number; end: number; rate: 1 | 2 | 3 | 4 | 5 }>,
  trimStart: number,
  trimEnd: number
): number {
  const target = Math.max(trimStart, Math.min(value, trimEnd));
  let cursor = trimStart;
  let outputTime = 0;
  const ordered = [...effects].sort((a, b) => a.start - b.start);
  for (const effect of ordered) {
    const start = Math.max(trimStart, effect.start);
    const end = Math.min(trimEnd, effect.end);
    if (end <= cursor) continue;
    if (start >= target) break;
    if (start > cursor) {
      const normalEnd = Math.min(start, target);
      outputTime += normalEnd - cursor;
      cursor = normalEnd;
      if (cursor >= target) return outputTime;
    }
    const spedEnd = Math.min(end, target);
    outputTime += Math.max(0, spedEnd - cursor) / effect.rate;
    cursor = Math.max(cursor, spedEnd);
    if (cursor >= target) return outputTime;
  }
  return outputTime + Math.max(0, target - cursor);
}

export type TimelineSource = { path: string; kind: "video" | "audio" | "image" };

/** The file behind every timeline item id: project recordings and imports. */
export function collectTimelineSources(
  rootPath: string,
  project: ProjectFile,
  document: Pick<EditorProjectStateFile, "imports">
): Map<string, TimelineSource> {
  const sourceById = new Map<string, TimelineSource>();
  addProjectSource(sourceById, `${project.id}:screen`, rootPath, project.tracks.screen, "video");
  addProjectSource(sourceById, `${project.id}:audio`, rootPath, project.tracks.micWav ?? project.tracks.micWebm, "audio");
  addProjectSource(sourceById, `${project.id}:system-audio`, rootPath, project.tracks.systemWav ?? project.tracks.systemWebm, "audio");
  for (const imported of document.imports) {
    sourceById.set(imported.id, { path: resolveContainedProjectPath(rootPath, imported.relativePath), kind: imported.kind });
  }
  return sourceById;
}

function addProjectSource(
  target: Map<string, { path: string; kind: "video" | "audio" | "image" }>,
  id: string,
  rootPath: string,
  track: ProjectFile["tracks"][keyof ProjectFile["tracks"]] | undefined,
  kind: "video" | "audio"
) {
  if (track) target.set(id, { path: resolveContainedProjectPath(rootPath, track.path), kind });
}

/**
 * Clean up audio for an export: which clips get noise removal or levelling,
 * whether the finished mix is levelled, and where music ducks under speech.
 */
export async function planAudioCleanup(input: {
  rootPath: string;
  project: ProjectFile;
  document: EditorProjectStateFile;
  format: ExportVideoFormat;
}): Promise<{
  segment: (segment: TimelineSegment) => TimelineCompositionAudioTreatment | undefined;
  loudnessTarget: number | null;
  ducking: { amount: number; ranges: TimeRange[] } | null;
}> {
  const { state } = input.document;
  const projectId = input.project.id;
  const cleanup = { ...defaultVoiceCleanup, ...state.voiceCleanup };
  const music = new Set(state.backgroundAudioIds);
  const isVoice = (itemId: string) => isVoiceItem(itemId, projectId, state.backgroundAudioIds);
  const wantsDucking = Boolean(state.musicDucking?.enabled) && input.format !== "gif" &&
    state.timelineSegments.some((segment) => music.has(segment.itemId));
  const ranges = wantsDucking
    ? getDuckRanges((await findTimelineAudibleRanges({
      rootPath: input.rootPath, project: input.project, document: input.document, include: isVoice
    })).audible)
    : [];
  const ducking = ranges.length > 0 && state.musicDucking ? { amount: state.musicDucking.amount, ranges } : null;
  const wantsNoise = (segment: TimelineSegment) => (cleanup.noise && isVoice(segment.itemId)) || Boolean(segment.cleanup?.noise);
  // Each file's hiss is measured once, before the clips are planned.
  const sources = collectTimelineSources(input.rootPath, input.project, input.document);
  const floors = new Map<string, number>();
  for (const segment of state.timelineSegments) {
    const source = sources.get(segment.itemId);
    if (!wantsNoise(segment) || !source || source.kind === "image" || floors.has(segment.itemId)) continue;
    if (source.kind === "video" && !(await mediaHasAudio(source.path))) continue;
    floors.set(segment.itemId, await getNoiseFloorDb(source.path));
  }
  return {
    loudnessTarget: cleanup.loudness ? cleanup.target : null,
    ducking,
    segment: (segment) => {
      const treatment: TimelineCompositionAudioTreatment = {};
      const floor = floors.get(segment.itemId);
      if (wantsNoise(segment) && floor !== undefined) {
        treatment.denoise = { reduction: getNoiseReductionDb(cleanup.noiseAmount), floor };
      }
      // With the whole mix levelled, one clip needs nothing extra.
      if (segment.cleanup?.loudness && !cleanup.loudness) treatment.level = cleanup.target;
      if (ducking && music.has(segment.itemId)) treatment.duck = true;
      return Object.keys(treatment).length > 0 ? treatment : undefined;
    }
  };
}

/** A video clip's colour for the export; images and untouched clips get none. */
function getExportColor(
  rootPath: string,
  state: EditorProjectStateFile["state"],
  segment: TimelineSegment
): TimelineCompositionColor | undefined {
  const settings = getEffectiveColor(state.color, segment);
  if (!settings) return undefined;
  const lut = settings.lut ? (state.colorLuts ?? []).find((item) => item.id === settings.lut) : undefined;
  if (settings.lut && !lut) throw new Error("A clip uses a LUT that isn't in this project any more. Pick another look for it.");
  return {
    stages: getColorStages(settings),
    lutPath: lut ? resolveContainedProjectPath(rootPath, lut.relativePath) : null
  };
}
