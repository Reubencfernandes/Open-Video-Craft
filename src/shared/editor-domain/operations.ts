import { finite, isShapeOverlay, isSubtitleSegment, isTextOverlay, validateEditorStateSnapshot } from "./schema";
import { getAudioLaneLevelKey } from "./audio-levels";
import { defaultMusicDucking, defaultVoiceCleanup } from "./audio-cleanup";
import { colorLooks, isNeutralColor, neutralColor } from "./color";
import { getLanguageName, isLanguageCode } from "./translations";
import {
  createTranscript,
  getRecordingPieces,
  getTranscriptIndexes,
  getTranscriptView,
  getWordCutRanges,
  transcriptCutPadding
} from "./transcript";
import {
  clickZoomPrefix,
  defaultCursorSettings,
  getTimelineClicks,
  planClickZooms,
  type PointerRecording
} from "./pointer";
import { getTimelinePointerPositions } from "./pointer";
import {
  createCanvasLayout,
  defaultCanvasSettings,
  getCanvasLayout,
  getFramingWindow,
  normalizeFramingPoints,
  planFollowFraming
} from "./canvas";
import { clampKeyframeValue, keyframeRanges, mergeKeyframes } from "./keyframes";
import { createClipPlacement, getOverlayLanes, getOverlayTrackNumber, updateClipPlacement } from "./tracks";
import { getLayoutPresetCameraFrame } from "./layout-presets";
import {
  cleanupCutRanges,
  defaultPauseOptions,
  findFillerCandidates,
  findPauseCandidates
} from "./cleanup";
import type { TimeRange } from "./cleanup";
import { checkYouTubeChapters, getChapters } from "./chapters";
import type {
  ClipAudioCleanup,
  ColorSettings,
  EditorEditOperation,
  EditorEditResult,
  BrandKitPart,
  EditorStateSnapshot,
  ClipTransition,
  FramingPoint,
  LowerThird,
  Redaction,
  SpeedEffect,
  SubtitleSegment,
  Transcript,
  TranscriptWord,
  SubtitleWord,
  TimelineSegment,
  TrimRange,
  ZoomEffect
} from "./types";

/** Returns the furthest occupied timeline point, independent of export range. */
export function getEditorDuration(state: EditorStateSnapshot): number {
  return state.timelineSegments.reduce((max, segment) => Math.max(max, segment.end), 0);
}

/** Facts about the project's media that some operations need but the state lacks. */
export interface EditorOperationContext {
  /** Where the timeline has audible sound, in timeline seconds (needed by remove_pauses). */
  audibleRanges?: TimeRange[];
  /** The recorded pointer data and the screen recording's item id (needed by zoom_on_clicks and a following crop). */
  pointer?: { recording: PointerRecording | null; itemId: string };
  /** Items that may go on a video track: the screen recording and imported videos and pictures. */
  videoItemIds?: ReadonlySet<string>;
}

/**
 * Applies a complete agent edit plan to a clone of the snapshot. Operations are
 * all-or-nothing: any invalid clip, overlap, range, or final state throws before
 * the caller persists a revision.
 */
export function applyEditorOperations(
  state: EditorStateSnapshot,
  operations: readonly EditorEditOperation[],
  context: EditorOperationContext = {}
): EditorEditResult {
  let next = structuredClone(state);
  const previousDuration = getEditorDuration(next);
  const affected = new Set<string>();
  const warnings: string[] = [];

  for (const operation of operations) {
    switch (operation.type) {
      case "remove_ranges": {
        removeRanges(
          next,
          normalizeRanges(operation.ranges),
          affected,
          operation.keepBackgroundAudio ? new Set(next.backgroundAudioIds) : null
        );
        break;
      }
      case "remove_pauses": {
        if (!context.audibleRanges) {
          throw new Error("Pause detection needs the project's audio, which isn't available for this edit.");
        }
        if (JSON.stringify(next.timelineSegments) !== JSON.stringify(state.timelineSegments)) {
          throw new Error("Put remove_pauses before any other edit that changes the timeline.");
        }
        const cuts = cleanupCutRanges(findPauseCandidates(context.audibleRanges, getEditorDuration(next), {
          minDuration: operation.minDuration,
          padding: operation.padding ?? defaultPauseOptions.padding
        }));
        if (cuts.length === 0) warnings.push(`No pauses of ${operation.minDuration} s or longer were found.`);
        else removeCleanupCuts(next, cuts, affected, warnings);
        break;
      }
      case "remove_filler_words": {
        if (!next.subtitles.some((subtitle) => (subtitle.words?.length ?? 0) > 0)) {
          throw new Error("Filler words need a transcript with word timings. Generate subtitles first.");
        }
        const cuts = cleanupCutRanges(
          findFillerCandidates(next.subtitles, operation.words).filter((candidate) => candidate.suggested)
        );
        if (cuts.length === 0) warnings.push("No filler words of the requested kinds were found.");
        else removeCleanupCuts(next, cuts, affected, warnings);
        break;
      }
      case "set_voice_cleanup": {
        if (operation.segmentId) {
          // One clip: noise and loudness only; the amount and target stay shared.
          const index = findSegmentIndex(next, operation.segmentId);
          const target = next.timelineSegments[index];
          const cleanup = { ...target.cleanup };
          if (operation.noise !== undefined) cleanup.noise = operation.noise;
          if (operation.loudness !== undefined) cleanup.loudness = operation.loudness;
          const kept = Object.fromEntries(Object.entries(cleanup).filter(([, on]) => on)) as ClipAudioCleanup;
          next.timelineSegments[index] = { ...target, cleanup: Object.keys(kept).length ? kept : undefined };
          if (!next.timelineSegments[index].cleanup) delete next.timelineSegments[index].cleanup;
          affected.add(target.id);
          break;
        }
        const current = next.voiceCleanup ?? defaultVoiceCleanup;
        next.voiceCleanup = {
          noise: operation.noise ?? current.noise,
          noiseAmount: operation.noiseAmount ?? current.noiseAmount,
          loudness: operation.loudness ?? current.loudness,
          target: operation.target ?? current.target
        };
        break;
      }
      case "set_color": {
        const index = operation.segmentId ? findSegmentIndex(next, operation.segmentId) : -1;
        const target = index >= 0 ? next.timelineSegments[index] : null;
        if (target && target.track !== "video") throw new Error(`Clip "${target.id}" has no picture to colour.`);
        if (operation.lut && !(next.colorLuts ?? []).some((lut) => lut.id === operation.lut)) {
          throw new Error(`Unknown LUT "${operation.lut}"; import the .cube file in the Style tool first.`);
        }
        const current = (target ? target.color ?? next.color : next.color) ?? neutralColor;
        const base = operation.look ? { ...colorLooks.find((look) => look.id === operation.look)!.settings, lut: current.lut ?? null } : current;
        const color: ColorSettings = {
          brightness: operation.brightness ?? base.brightness,
          contrast: operation.contrast ?? base.contrast,
          saturation: operation.saturation ?? base.saturation,
          temperature: operation.temperature ?? base.temperature,
          vignette: operation.vignette ?? base.vignette,
          lut: operation.lut !== undefined ? operation.lut : base.lut ?? null
        };
        if (target) {
          const { color: _old, ...rest } = target;
          next.timelineSegments[index] = operation.reset ? rest : { ...rest, color };
          affected.add(target.id);
        } else if (operation.reset || isNeutralColor(color)) {
          delete next.color;
        } else {
          next.color = color;
        }
        break;
      }
      case "set_music_ducking": {
        const current = next.musicDucking ?? defaultMusicDucking;
        next.musicDucking = { enabled: operation.enabled ?? current.enabled, amount: operation.amount ?? current.amount };
        break;
      }
      case "split_clip": {
        const index = findSegmentIndex(next, operation.segmentId);
        const target = next.timelineSegments[index];
        requireRange(operation.at, target.start + 0.1, target.end - 0.1, "split time");
        const right: TimelineSegment = {
          ...target,
          id: `${target.itemId}:segment-agent-${createRuntimeId()}`,
          start: operation.at,
          sourceStart: target.sourceStart + operation.at - target.start
        };
        next.timelineSegments.splice(index, 1, { ...target, end: operation.at }, right);
        affected.add(target.id);
        affected.add(right.id);
        break;
      }
      case "trim_clip": {
        const index = findSegmentIndex(next, operation.segmentId);
        const target = next.timelineSegments[index];
        const start = operation.timelineStart ?? target.start;
        const end = operation.timelineEnd ?? target.end;
        if (start < 0 || end - start < 0.1 || start >= target.end || end <= target.start) {
          throw new Error(`Invalid trim for clip "${target.id}".`);
        }
        next.timelineSegments[index] = {
          ...target,
          start,
          end,
          sourceStart: Math.max(0, target.sourceStart + start - target.start)
        };
        affected.add(target.id);
        break;
      }
      case "delete_clip": {
        const index = findSegmentIndex(next, operation.segmentId);
        const target = next.timelineSegments[index];
        next.timelineSegments.splice(index, 1);
        affected.add(target.id);
        if (operation.ripple) rippleAfterDeletedClip(next, target);
        break;
      }
      case "move_clip": {
        const index = findSegmentIndex(next, operation.segmentId);
        const target = next.timelineSegments[index];
        const start = Math.max(0, operation.timelineStart);
        next.timelineSegments[index] = {
          ...target,
          start,
          end: start + target.end - target.start,
          lane: target.track === "video" ? 0 : target.track === "overlay" ? target.lane : Math.max(0, Math.floor(operation.lane ?? target.lane))
        };
        affected.add(target.id);
        break;
      }
      case "sequence_clips":
        sequenceClips(next, operation, affected, warnings);
        break;
      case "set_audio": {
        if (!Number.isFinite(operation.gainDb) || operation.gainDb < -60 || operation.gainDb > 12) {
          throw new Error("Audio gain must be between -60 dB and +12 dB.");
        }
        next.audioLevels[operation.itemId] = {
          volume: Math.round(Math.pow(10, operation.gainDb / 20) * 10000) / 100,
          muted: operation.muted
        };
        break;
      }
      case "set_audio_lane": {
        next.audioLevels[getAudioLaneLevelKey(operation.lane)] = {
          volume: gainDbToVolume(operation.gainDb),
          muted: operation.muted
        };
        break;
      }
      case "set_master_volume":
        next.masterVolume = operation.volume;
        break;
      case "set_background_audio":
        next.backgroundAudioIds = [...new Set(operation.itemIds)];
        break;
      case "set_layout":
        next.layoutMode = operation.layoutMode;
        // A preset is a complete look: overlap and presenter move the camera
        // to their own spot, and bubbles return it to the chosen grid position.
        next.cameraFrame = getLayoutPresetCameraFrame(
          operation.layoutMode,
          next.cameraPosition,
          next.cameraSize
        );
        break;
      case "set_background":
        next.backgroundStyle = operation.style;
        next.activeBackgroundCategory = operation.category;
        next.customBackgroundImportId = operation.style === "custom"
          ? operation.customImportId ?? next.customBackgroundImportId
          : null;
        if (operation.style === "custom" && !next.customBackgroundImportId) {
          throw new Error("A custom background requires an imported image ID.");
        }
        break;
      case "set_camera":
        if (operation.size !== undefined) next.cameraSize = operation.size;
        if (operation.position !== undefined) next.cameraPosition = operation.position;
        if (operation.shape !== undefined) next.cameraShape = operation.shape;
        if (operation.borderStyle !== undefined) next.cameraBorderStyle = operation.borderStyle;
        if (operation.contentTransform !== undefined) next.cameraContentTransform = structuredClone(operation.contentTransform);
        if (operation.frame !== undefined) next.cameraFrame = structuredClone(operation.frame);
        break;
      case "set_screen":
        if (operation.position !== undefined) next.screenPosition = structuredClone(operation.position);
        if (operation.aspectRatio !== undefined) next.screenAspectRatio = operation.aspectRatio;
        if (operation.cornerStyle !== undefined) next.videoCornerStyle = operation.cornerStyle;
        break;
      case "set_text_overlay":
        if (!isTextOverlay(operation.overlay)) throw new Error("Invalid text overlay.");
        validateEffectRange(operation.overlay, getEditorDuration(next), "Text overlay");
        next.textOverlays = upsertTimedEffect(next.textOverlays ?? [], structuredClone(operation.overlay));
        break;
      case "set_shape_overlay":
        if (!isShapeOverlay(operation.shape)) {
          throw new Error("Invalid shape: it must stay inside the frame (an arrow runs from x, y to x + width, y + height), with a #rrggbb colour and a line width of 1–24.");
        }
        validateEffectRange(operation.shape, getEditorDuration(next), "Shape");
        next.shapeOverlays = upsertTimedEffect(next.shapeOverlays ?? [], structuredClone(operation.shape));
        break;
      case "remove_shape_overlay": {
        const shapes = next.shapeOverlays ?? [];
        if (!shapes.some((shape) => shape.id === operation.id)) throw new Error(`Unknown shape "${operation.id}".`);
        next.shapeOverlays = shapes.filter((shape) => shape.id !== operation.id);
        break;
      }
      case "remove_text_overlay": {
        const overlays = next.textOverlays ?? [];
        if (!overlays.some((overlay) => overlay.id === operation.id)) {
          throw new Error(`Unknown text overlay "${operation.id}".`);
        }
        next.textOverlays = overlays.filter((overlay) => overlay.id !== operation.id);
        if (next.keyframes?.some((key) => key.target === `text:${operation.id}`)) {
          next.keyframes = next.keyframes.filter((key) => key.target !== `text:${operation.id}`);
        }
        break;
      }
      case "set_subtitle_preferences":
        if (operation.language !== undefined) next.subtitleLanguage = operation.language;
        if (operation.style !== undefined) next.subtitleStyle = operation.style;
        if (operation.shownLanguage !== undefined) {
          if (operation.shownLanguage !== null && !(next.subtitleTranslations ?? []).some((item) => item.language === operation.shownLanguage)) {
            throw new Error(`There are no ${getLanguageName(operation.shownLanguage)} subtitles; translate them first.`);
          }
          next.subtitleShownLanguage = operation.shownLanguage;
        }
        break;
      case "translate_subtitles": {
        if (!isLanguageCode(operation.language)) throw new Error(`"${operation.language}" isn't a language code like "es" or "pt-BR".`);
        if (operation.language === next.subtitleLanguage) {
          throw new Error(`The subtitles are already in ${getLanguageName(operation.language)}.`);
        }
        if (next.subtitles.length === 0) throw new Error("There are no subtitles to translate; generate them first.");
        const known = new Set(next.subtitles.map((subtitle) => subtitle.id));
        const unknown = operation.lines.find((line) => !known.has(line.id));
        if (unknown) throw new Error(`Unknown subtitle "${unknown.id}"; translate the ids from the original subtitles.`);
        const translations = [...(next.subtitleTranslations ?? [])];
        const index = translations.findIndex((item) => item.language === operation.language);
        const current = index >= 0 ? translations[index] : { language: operation.language, name: getLanguageName(operation.language) ?? operation.language, lines: {} };
        const lines = { ...current.lines };
        for (const line of operation.lines) {
          const text = line.text.replace(/\r\n?/g, "\n").trim();
          if (text) lines[line.id] = text; else delete lines[line.id];
        }
        const updated = { ...current, name: operation.name ?? current.name, lines };
        if (index >= 0) translations[index] = updated; else translations.push(updated);
        next.subtitleTranslations = translations;
        break;
      }
      case "cut_words": {
        next.transcript ??= createTranscript(next.subtitles, next.timelineSegments);
        if (!next.transcript) throw new Error("Edit by transcript needs subtitles of the recording; generate them first.");
        const view = getTranscriptView(next.transcript, next.timelineSegments);
        const ranges = getWordCutRanges(view, getTranscriptIndexes(view, operation.cuts));
        if (ranges.length === 0) warnings.push("Those words are already cut.");
        else removeCleanupCuts(next, ranges, affected, warnings);
        break;
      }
      case "restore_words": {
        if (!next.transcript) throw new Error("Nothing has been cut from the transcript.");
        const known = new Set(next.transcript.sentences.map((sentence) => sentence.id));
        const unknown = operation.sentenceIds?.find((id) => !known.has(id));
        if (unknown) throw new Error(`Unknown sentence "${unknown}"; use the ids from get_transcript.`);
        const restored = restoreTranscriptWords(next, next.transcript, operation.sentenceIds ? new Set(operation.sentenceIds) : null, affected);
        if (restored === 0) warnings.push("Nothing to bring back: those words are all in the video.");
        break;
      }
      case "set_cursor": {
        const current = next.cursor ?? defaultCursorSettings;
        next.cursor = {
          clickEffect: operation.clickEffect ?? current.clickEffect,
          clickColor: (operation.clickColor ?? current.clickColor).toLowerCase(),
          showShortcuts: operation.showShortcuts ?? current.showShortcuts
        };
        break;
      }
      case "zoom_on_clicks": {
        const recording = context.pointer?.recording ?? null;
        if (!context.pointer || !recording) {
          throw new Error("This recording has no pointer data, so there are no clicks to zoom on. Recordings made with this version save it.");
        }
        if (!recording.capturedClicks) {
          throw new Error("Clicks were not captured for this recording (the input helper was not available), only pointer positions.");
        }
        const clicks = getTimelineClicks(next.timelineSegments, recording, context.pointer.itemId);
        if (clicks.length === 0) throw new Error("None of the recorded clicks are still on the timeline.");
        const removed = next.zoomEffects.filter((zoom) => zoom.id.startsWith(clickZoomPrefix));
        const kept = next.zoomEffects.filter((zoom) => !zoom.id.startsWith(clickZoomPrefix));
        const planned = planClickZooms(clicks, getEditorDuration(next), kept, operation.depth);
        next.zoomEffects = [...kept, ...planned].sort((a, b) => a.start - b.start);
        validateNonOverlappingEffects(next.zoomEffects, "Zoom");
        for (const zoom of [...removed, ...planned]) addClipsInRange(next.timelineSegments, zoom.start, zoom.end, affected);
        if (planned.length === 0) warnings.push("Every click falls inside a zoom you placed by hand, so no click zooms were added.");
        break;
      }
      case "add_video_track": {
        const lanes = getOverlayLanes(next);
        if (lanes.length >= 8) throw new Error("There can be at most 9 video tracks.");
        const lane = lanes.length > 0 ? Math.max(...lanes) + 1 : 0;
        next.videoTracks = [...(next.videoTracks ?? []), { lane }];
        warnings.push(`Added Video ${getOverlayTrackNumber(lane)}.`);
        break;
      }
      case "set_video_track": {
        const lane = operation.track - 2;
        if (!getOverlayLanes(next).includes(lane)) throw new Error(`There is no Video ${operation.track} track.`);
        const tracks = (next.videoTracks ?? []).filter((track) => track.lane !== lane);
        const current = next.videoTracks?.find((track) => track.lane === lane) ?? { lane };
        next.videoTracks = [...tracks, {
          ...current,
          ...(operation.hidden !== undefined ? { hidden: operation.hidden } : {}),
          ...(operation.locked !== undefined ? { locked: operation.locked } : {})
        }].sort((a, b) => a.lane - b.lane);
        break;
      }
      case "move_clip_to_track": {
        if (!operation.segmentId === !operation.itemId) throw new Error("Give either segmentId (a clip to move) or itemId (media to add).");
        const toMain = operation.track === 1;
        let draft: TimelineSegment;
        let index = -1;
        if (operation.segmentId) {
          index = findSegmentIndex(next, operation.segmentId);
          const source = next.timelineSegments[index];
          if (source.track === "audio") throw new Error(`Clip "${source.id}" is audio; only video and image clips go on video tracks.`);
          const start = operation.start ?? source.start;
          draft = { ...source, start, end: operation.end ?? start + (source.end - source.start), sourceStart: operation.sourceStart ?? source.sourceStart };
        } else {
          if (context.videoItemIds && !context.videoItemIds.has(operation.itemId!)) {
            throw new Error(`"${operation.itemId}" is not a video or picture in this project; only those go on video tracks.`);
          }
          const start = operation.start ?? 0;
          draft = {
            id: `${operation.itemId}:segment-${createRuntimeId()}`,
            itemId: operation.itemId!,
            track: "overlay",
            lane: 0,
            start,
            end: operation.end ?? start + 5,
            sourceStart: operation.sourceStart ?? 0,
            ...(operation.end === undefined ? { pendingDuration: true } : {})
          };
        }
        if (draft.end - draft.start < 0.1) throw new Error("A clip must be at least 0.1 s long.");
        if (toMain) {
          const { placement: _placement, ...rest } = draft;
          draft = { ...rest, track: "video", lane: 0 };
        } else {
          const lane = operation.track - 2;
          if (!getOverlayLanes(next).includes(lane) && lane > (getOverlayLanes(next).at(-1) ?? -1) + 1) {
            throw new Error(`Add Video ${operation.track - 1} first; tracks are numbered without gaps.`);
          }
          draft = { ...draft, track: "overlay", lane, placement: draft.placement ?? createClipPlacement() };
          if (draft.color) delete draft.color;
        }
        const clash = next.timelineSegments.find((other, otherIndex) => otherIndex !== index &&
          other.track === draft.track && other.lane === draft.lane && other.start < draft.end - 0.01 && draft.start < other.end - 0.01);
        if (clash) throw new Error(`That overlaps clip "${clash.id}" on Video ${toMain ? 1 : operation.track}.`);
        if (index >= 0) next.timelineSegments[index] = draft;
        else next.timelineSegments.push(draft);
        if (!toMain && !(next.videoTracks ?? []).some((track) => track.lane === draft.lane)) {
          next.videoTracks = [...(next.videoTracks ?? []), { lane: draft.lane }].sort((a, b) => a.lane - b.lane);
        }
        affected.add(draft.id);
        break;
      }
      case "set_clip_placement": {
        const index = findSegmentIndex(next, operation.segmentId);
        const target = next.timelineSegments[index];
        if (target.track !== "overlay") throw new Error(`Clip "${target.id}" is on Video 1; move it to Video 2 or above to place it.`);
        const { type: _type, segmentId: _segmentId, ...change } = operation;
        next.timelineSegments[index] = { ...target, placement: updateClipPlacement(target.placement ?? createClipPlacement(), change) };
        affected.add(target.id);
        break;
      }
      case "set_keyframes": {
        if (operation.target !== "camera" && !(next.textOverlays ?? []).some((overlay) => `text:${overlay.id}` === operation.target)) {
          throw new Error(`There is no text overlay ${operation.target.slice(5)} to animate.`);
        }
        const added = operation.keyframes.map((key) => {
          const [min, max] = keyframeRanges[key.property];
          if (key.value < min || key.value > max) {
            throw new Error(`${key.property} keyframes must be between ${min} and ${max}.`);
          }
          return {
            target: operation.target,
            property: key.property,
            time: Math.round(key.time * 1000) / 1000,
            value: clampKeyframeValue(key.property, key.value),
            easing: key.easing ?? "smooth"
          };
        });
        next.keyframes = mergeKeyframes(next.keyframes ?? [], added, operation.replace === true);
        for (const key of added) addClipsInRange(next.timelineSegments, key.time, key.time + 0.01, affected);
        break;
      }
      case "remove_keyframes": {
        const before = next.keyframes ?? [];
        next.keyframes = before.filter((key) =>
          key.target !== operation.target ||
          (operation.property !== undefined && key.property !== operation.property) ||
          (operation.times !== undefined && !operation.times.some((time) => Math.abs(time - key.time) < 0.01))
        );
        if (next.keyframes.length === before.length) warnings.push("No keyframes matched, so nothing was removed.");
        break;
      }
      case "set_canvas_shape": {
        const current = next.canvas ?? defaultCanvasSettings;
        next.canvas = { shape: operation.shape, layouts: { ...current.layouts } };
        break;
      }
      case "set_screen_crop": {
        const current = next.canvas ?? defaultCanvasSettings;
        const shape = operation.shape ?? current.shape;
        if (shape === "wide") {
          throw new Error("16:9 shows the whole picture. Pick a 9:16, 1:1 or 4:5 shape (set_canvas_shape) or name one in shape.");
        }
        const layout = getCanvasLayout(current, shape) ?? createCanvasLayout();
        const updated = {
          ...layout,
          screen: operation.screen ?? layout.screen,
          x: operation.x ?? layout.x,
          camera: operation.camera ?? layout.camera,
          smoothing: operation.smoothing ?? layout.smoothing
        };
        if (operation.points) {
          updated.points = normalizeFramingPoints(operation.points);
        } else if (operation.screen === "follow") {
          const recording = context.pointer?.recording ?? null;
          if (!context.pointer || !recording || recording.moves.length + recording.clicks.length === 0) {
            throw new Error("This recording has no pointer data, so the crop can't follow the cursor. Use screen \"crop\" with points instead.");
          }
          const positions = getTimelinePointerPositions(next.timelineSegments, recording, context.pointer.itemId);
          if (positions.length === 0) throw new Error("None of the recorded pointer movement is still on the timeline.");
          updated.points = planFollowFraming(positions, getFramingWindow(shape), updated.smoothing);
          if (updated.points.length <= 1) warnings.push("The pointer stays in one area, so the crop holds still there.");
        }
        next.canvas = { shape: current.shape, layouts: { ...current.layouts, [shape]: updated } };
        break;
      }
      case "remove_subtitle_language": {
        const translations = next.subtitleTranslations ?? [];
        if (!translations.some((item) => item.language === operation.language)) {
          throw new Error(`There are no ${getLanguageName(operation.language)} subtitles.`);
        }
        next.subtitleTranslations = translations.filter((item) => item.language !== operation.language);
        if (next.subtitleShownLanguage === operation.language) next.subtitleShownLanguage = null;
        break;
      }
      case "set_editor_view":
        if (operation.previewQuality !== undefined) next.previewQuality = operation.previewQuality;
        if (operation.timelineZoom !== undefined) next.timelineZoom = operation.timelineZoom;
        if (operation.previewZoom !== undefined) next.previewZoom = operation.previewZoom;
        break;
      case "import_media":
        next.pendingMediaImport = {
          requestId: createRuntimeId(),
          paths: [...operation.paths],
          placement: operation.placement,
          timelineStart: operation.timelineStart ?? 0
        };
        warnings.push("Media import was queued for the open editor.");
        break;
      case "generate_music":
        next.pendingMusicGeneration = {
          requestId: createRuntimeId(),
          engine: operation.engine,
          prompt: operation.prompt.trim(),
          lyrics: operation.lyrics ?? ""
        };
        warnings.push("Music generation was queued for the open editor.");
        break;
      case "set_zoom": {
        const effect: ZoomEffect = {
          id: operation.id,
          start: operation.start,
          end: operation.end,
          speed: operation.speed,
          easing: operation.easing,
          bezier: operation.bezier,
          scale: operation.scale,
          targetX: operation.targetX,
          targetY: operation.targetY
        };
        validateEffectRange(effect, getEditorDuration(next), "Zoom");
        if (effect.scale < 1 || effect.scale > 4) throw new Error("Zoom scale must be between 1x and 4x.");
        if (effect.targetX < 0 || effect.targetX > 100 || effect.targetY < 0 || effect.targetY > 100) {
          throw new Error("Zoom target coordinates must be percentages between 0 and 100.");
        }
        if (effect.bezier?.some((point) => !finite(point) || point < 0 || point > 1)) {
          throw new Error("Zoom Bézier points must be between 0 and 1.");
        }
        next.zoomEffects = upsertTimedEffect(next.zoomEffects, effect);
        validateNonOverlappingEffects(next.zoomEffects, "Zoom");
        addClipsInRange(next.timelineSegments, effect.start, effect.end, affected);
        break;
      }
      case "remove_zoom": {
        const index = next.zoomEffects.findIndex((item) => item.id === operation.id);
        if (index < 0) throw new Error(`Unknown zoom effect "${operation.id}".`);
        const [removed] = next.zoomEffects.splice(index, 1);
        addClipsInRange(next.timelineSegments, removed.start, removed.end, affected);
        break;
      }
      case "set_speed": {
        const effect: SpeedEffect = {
          id: operation.id,
          start: operation.start,
          end: operation.end,
          rate: operation.rate
        };
        validateEffectRange(effect, getEditorDuration(next), "Speed");
        if (![1, 2, 3, 4, 5].includes(effect.rate)) throw new Error("Speed rate must be from 1x to 5x.");
        next.speedEffects = upsertTimedEffect(next.speedEffects, effect);
        validateNonOverlappingEffects(next.speedEffects, "Speed");
        addClipsInRange(next.timelineSegments, effect.start, effect.end, affected);
        break;
      }
      case "remove_speed": {
        const index = next.speedEffects.findIndex((item) => item.id === operation.id);
        if (index < 0) throw new Error(`Unknown speed effect "${operation.id}".`);
        const [removed] = next.speedEffects.splice(index, 1);
        addClipsInRange(next.timelineSegments, removed.start, removed.end, affected);
        break;
      }
      case "set_transition": {
        const transition: ClipTransition = {
          id: `${operation.fromSegmentId}:${operation.toSegmentId}:transition`,
          fromSegmentId: operation.fromSegmentId,
          toSegmentId: operation.toSegmentId,
          type: operation.transition,
          duration: operation.duration
        };
        const current = next.transitions ?? [];
        next.transitions = [
          ...current.filter((item) =>
            item.fromSegmentId !== operation.fromSegmentId || item.toSegmentId !== operation.toSegmentId
          ),
          transition
        ];
        validateClipTransitions(next.timelineSegments, next.transitions);
        affected.add(operation.fromSegmentId);
        affected.add(operation.toSegmentId);
        break;
      }
      case "remove_transition":
        next.transitions = (next.transitions ?? []).filter((item) =>
          item.fromSegmentId !== operation.fromSegmentId || item.toSegmentId !== operation.toSegmentId
        );
        affected.add(operation.fromSegmentId);
        affected.add(operation.toSegmentId);
        break;
      case "replace_subtitles":
        if (!operation.segments.every(isSubtitleSegment)) throw new Error("Invalid subtitle segments.");
        next.subtitles = structuredClone(operation.segments);
        next.subtitleLanguage = operation.language;
        next.subtitleStyle = operation.style;
        break;
      case "update_subtitle": {
        const index = next.subtitles.findIndex((item) => item.id === operation.id);
        if (index < 0) throw new Error(`Unknown subtitle "${operation.id}".`);
        const updated = { ...next.subtitles[index], ...operation } as SubtitleSegment & { type?: string };
        delete updated.type;
        if (!isSubtitleSegment(updated)) throw new Error(`Invalid subtitle update for "${operation.id}".`);
        if (operation.text !== undefined) delete updated.words;
        next.subtitles[index] = updated;
        break;
      }
      case "set_export_range":
        if (operation.start < 0 || operation.end <= operation.start) throw new Error("Invalid export range.");
        next.trimRange = { start: operation.start, end: operation.end };
        break;
      case "set_marker": {
        const duration = getEditorDuration(next);
        if (operation.marker.time > duration) throw new Error(`Marker "${operation.marker.id}" is past the end of the video.`);
        next.markers = [...(next.markers ?? []).filter((marker) => marker.id !== operation.marker.id), { ...operation.marker }]
          .sort((a, b) => a.time - b.time);
        break;
      }
      case "add_redaction": {
        const redaction = { ...operation.redaction, track: null };
        validateRedaction(redaction, getEditorDuration(next));
        if ((next.redactions ?? []).some((item) => item.id === redaction.id)) {
          throw new Error(`A hidden area with id "${redaction.id}" already exists.`);
        }
        next.redactions = [...(next.redactions ?? []), redaction].sort((a, b) => a.start - b.start);
        break;
      }
      case "update_redaction": {
        const redactions = next.redactions ?? [];
        const index = redactions.findIndex((item) => item.id === operation.id);
        if (index < 0) throw new Error(`Unknown hidden area "${operation.id}".`);
        const current = redactions[index];
        const moved = ["x", "y", "width", "height", "start", "end"].some((key) => key in operation.changes);
        const updated = { ...current, ...operation.changes, track: moved || operation.changes.follow === false ? null : current.track ?? null };
        validateRedaction(updated, getEditorDuration(next));
        next.redactions = redactions.map((item, itemIndex) => itemIndex === index ? updated : item);
        if (moved && updated.follow) warnings.push(`“${updated.label || updated.id}” moved; open the editor to follow the area again.`);
        break;
      }
      case "remove_redaction": {
        if (!(next.redactions ?? []).some((item) => item.id === operation.id)) {
          throw new Error(`Unknown hidden area "${operation.id}".`);
        }
        next.redactions = (next.redactions ?? []).filter((item) => item.id !== operation.id);
        break;
      }
      case "apply_brand_kit":
        next.pendingBrandKit = {
          requestId: createRuntimeId(),
          parts: [...new Set<BrandKitPart>(operation.parts ?? ["watermark", "intro", "outro", "lower_third"])]
        };
        warnings.push("The brand kit was queued for the open editor; parts the kit has no file or text for are skipped.");
        break;
      case "set_watermark": {
        if (operation.importId === null) {
          next.watermark = null;
          break;
        }
        const current = next.watermark ?? null;
        const importId = operation.importId ?? current?.importId;
        if (!importId) throw new Error("set_watermark needs importId: an image imported into the project.");
        next.watermark = {
          importId,
          corner: operation.corner ?? current?.corner ?? "bottom-right",
          opacity: operation.opacity ?? current?.opacity ?? 70,
          size: operation.size ?? current?.size ?? 12
        };
        break;
      }
      case "remove_marker": {
        const markers = next.markers ?? [];
        if (!markers.some((marker) => marker.id === operation.id)) throw new Error(`Marker "${operation.id}" does not exist.`);
        next.markers = markers.filter((marker) => marker.id !== operation.id);
        break;
      }
      case "set_chapters": {
        const duration = getEditorDuration(next);
        const chapters = operation.chapters.map((chapter, index) => ({
          id: `chapter-${createRuntimeId()}-${index}`,
          time: chapter.time,
          title: chapter.title.trim(),
          chapter: true
        }));
        const check = checkYouTubeChapters(getChapters(chapters, duration));
        if (!check.ok) throw new Error(check.message);
        // Earlier chapters stay as plain markers, so nothing the user placed is lost.
        next.markers = [
          ...(next.markers ?? []).map((marker) => ({ ...marker, chapter: false })),
          ...chapters
        ].sort((a, b) => a.time - b.time);
        break;
      }
    }
  }

  validateFinalState(next);
  return {
    state: next,
    affectedClipIds: [...affected],
    warnings,
    previousDuration,
    duration: getEditorDuration(next)
  };
}

/**
 * The editor's Clean up tool: ripple-cuts the chosen pause and filler spans
 * exactly as remove_pauses / remove_filler_words do.
 */
export function applyCleanupCuts(
  state: EditorStateSnapshot,
  cuts: readonly TimeRange[]
): EditorEditResult {
  const next = structuredClone(state);
  const previousDuration = getEditorDuration(next);
  const affected = new Set<string>();
  const warnings: string[] = [];
  if (cuts.length > 0) removeCleanupCuts(next, [...cuts], affected, warnings);
  validateFinalState(next);
  return { state: next, affectedClipIds: [...affected], warnings, previousDuration, duration: getEditorDuration(next) };
}

function validateEffectRange(
  effect: { start: number; end: number },
  timelineDuration: number,
  label: string
): void {
  if (!finite(effect.start) || !finite(effect.end) || effect.start < 0 || effect.end - effect.start < 0.2) {
    throw new Error(`${label} effects require a range of at least 0.2 seconds.`);
  }
  if (timelineDuration <= 0 || effect.end > timelineDuration + 0.01) {
    throw new Error(`${label} effects must stay inside the video timeline.`);
  }
}

function upsertTimedEffect<T extends { id: string }>(items: T[], effect: T): T[] {
  const index = items.findIndex((item) => item.id === effect.id);
  if (index < 0) return [...items, effect];
  return items.map((item, itemIndex) => itemIndex === index ? effect : item);
}

function validateNonOverlappingEffects(
  items: Array<{ id: string; start: number; end: number }>,
  label: string
): void {
  const ordered = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index].start < ordered[index - 1].end - 0.01) {
      throw new Error(`${label} effects "${ordered[index - 1].id}" and "${ordered[index].id}" overlap.`);
    }
  }
}

function addClipsInRange(
  segments: TimelineSegment[],
  start: number,
  end: number,
  affected: Set<string>
): void {
  for (const segment of segments) {
    if (segment.start < end && segment.end > start) affected.add(segment.id);
  }
}

function rippleAfterDeletedClip(state: EditorStateSnapshot, target: TimelineSegment): void {
  const length = target.end - target.start;
  state.timelineSegments = state.timelineSegments.map((segment) =>
    segment.start >= target.end ? shiftSegment(segment, -length) : segment
  );
  state.subtitles = shiftTimedAfter(state.subtitles, target.end, -length);
  state.textOverlays = shiftTimedAfter(state.textOverlays ?? [], target.end, -length);
  state.shapeOverlays = shiftTimedAfter(state.shapeOverlays ?? [], target.end, -length);
  state.zoomEffects = shiftTimedAfter(state.zoomEffects, target.end, -length);
  state.speedEffects = shiftTimedAfter(state.speedEffects, target.end, -length);
  state.trimRange = shiftTrimAfter(state.trimRange, target.end, -length);
  state.lowerThird = removeRangeFromLowerThird(state.lowerThird ?? null, { start: target.start, end: target.end });
  state.redactions = removeRangeFromRedactions(state.redactions ?? [], { start: target.start, end: target.end });
  state.markers = (state.markers ?? []).map((marker) =>
    marker.time >= target.end ? { ...marker, time: marker.time - length }
      : marker.time > target.start ? { ...marker, time: target.start }
        : marker
  );
}

function sequenceClips(
  state: EditorStateSnapshot,
  operation: Extract<EditorEditOperation, { type: "sequence_clips" }>,
  affected: Set<string>,
  warnings: string[]
): void {
  let cursor = Math.max(0, operation.start);
  const ids = new Set(operation.segmentIds);
  if (ids.size !== operation.segmentIds.length) throw new Error("sequence_clips contains duplicate IDs.");
  const mappings: TimelineMapping[] = [];
  for (const id of operation.segmentIds) {
    const index = findSegmentIndex(state, id);
    const target = state.timelineSegments[index];
    if (target.track !== "video") throw new Error(`Clip "${id}" is not a video clip.`);
    const duration = target.end - target.start;
    mappings.push({ oldStart: target.start, oldEnd: target.end, newStart: cursor });
    state.timelineSegments[index] = { ...target, start: cursor, end: cursor + duration, lane: 0 };
    cursor += duration + Math.max(0, operation.gap);
    affected.add(id);
  }
  state.subtitles = remapSubtitleItems(state.subtitles, mappings);
  state.timelineSegments = [
    ...state.timelineSegments.filter((segment) => segment.track !== "audio" || !isProjectLinkedAudioId(segment.itemId)),
    ...remapLinkedAudio(
      state.timelineSegments.filter((segment) => segment.track === "audio" && isProjectLinkedAudioId(segment.itemId)),
      mappings
    )
  ];
  for (const segment of state.timelineSegments) {
    if (segment.track === "video" && !ids.has(segment.id)) {
      warnings.push(`Video clip "${segment.id}" was not included in the requested sequence.`);
    }
  }
}

function validateFinalState(state: EditorStateSnapshot): void {
  validateTimeline(state.timelineSegments);
  validateClipTransitions(state.timelineSegments, state.transitions ?? []);
  if (!validateEditorStateSnapshot(state)) throw new Error("The edit plan produced an invalid editor state.");
  const duration = getEditorDuration(state);
  if (duration <= 0) return;
  if (state.trimRange.start >= duration) {
    throw new Error("The export range starts after the end of the edited timeline.");
  }
  if (state.trimRange.end > duration) state.trimRange.end = duration;
  if (state.trimRange.end > 0 && state.trimRange.end <= state.trimRange.start) {
    throw new Error("The export range is empty after applying the edit plan.");
  }
}

/**
 * Drops transition references that are no longer valid after manual clip
 * moves, trims, splits, or deletions. The editor uses this as housekeeping;
 * MCP plans instead fail atomically when they leave an invalid transition.
 */
export function sanitizeClipTransitions(
  segments: TimelineSegment[],
  transitions: readonly ClipTransition[]
): ClipTransition[] {
  const accepted: ClipTransition[] = [];
  for (const transition of transitions) {
    try {
      validateClipTransitions(segments, [...accepted, transition]);
      accepted.push(transition);
    } catch {
      // A stale transition is disposable metadata; the clips remain untouched.
    }
  }
  return accepted;
}

export function validateClipTransitions(
  segments: TimelineSegment[],
  transitions: readonly ClipTransition[]
): void {
  const videos = segments.filter((item) => item.track === "video").sort((a, b) => a.start - b.start);
  const indexById = new Map(videos.map((segment, index) => [segment.id, index]));
  const handleUsage = new Map<string, { incoming: number; outgoing: number }>();
  const boundaries = new Set<string>();

  for (const transition of transitions) {
    if (!Number.isFinite(transition.duration) || transition.duration < 0.1 || transition.duration > 2) {
      throw new Error("Transition duration must be between 0.1 and 2 seconds.");
    }
    const fromIndex = indexById.get(transition.fromSegmentId);
    const toIndex = indexById.get(transition.toSegmentId);
    if (fromIndex === undefined || toIndex !== fromIndex + 1) {
      throw new Error("Transitions must connect adjacent video clips in timeline order.");
    }
    const from = videos[fromIndex];
    const to = videos[toIndex];
    if (Math.abs(from.end - to.start) > 0.05) {
      throw new Error("Transitions require clips that meet at the same cut without a gap.");
    }
    const boundary = `${from.id}\u0000${to.id}`;
    if (boundaries.has(boundary)) throw new Error("A cut can contain only one transition.");
    boundaries.add(boundary);
    const fromUsage = handleUsage.get(from.id) ?? { incoming: 0, outgoing: 0 };
    const toUsage = handleUsage.get(to.id) ?? { incoming: 0, outgoing: 0 };
    fromUsage.outgoing = transition.duration / 2;
    toUsage.incoming = transition.duration / 2;
    handleUsage.set(from.id, fromUsage);
    handleUsage.set(to.id, toUsage);
  }

  for (const segment of videos) {
    const usage = handleUsage.get(segment.id);
    if (usage && usage.incoming + usage.outgoing > segment.end - segment.start - 0.1) {
      throw new Error(`Clip "${segment.id}" is too short for its transitions.`);
    }
  }
}

type TimelineRange = { start: number; end: number };
type TimelineMapping = { oldStart: number; oldEnd: number; newStart: number };

function normalizeRanges(ranges: TimelineRange[]): TimelineRange[] {
  const sorted = ranges.map((range) => {
    if (!finite(range.start) || !finite(range.end) || range.start < 0 || range.end <= range.start) {
      throw new Error("Removal ranges must have finite start/end values and positive duration.");
    }
    return { ...range };
  }).sort((a, b) => a.start - b.start);
  const merged: TimelineRange[] = [];
  for (const range of sorted) {
    const previous = merged.at(-1);
    if (previous && range.start <= previous.end) previous.end = Math.max(previous.end, range.end);
    else merged.push(range);
  }
  return merged;
}

/** Ripple-removes sorted, merged ranges from every timed part of the state. */
function removeRanges(
  next: EditorStateSnapshot,
  ranges: TimelineRange[],
  affected: Set<string>,
  continuousItemIds: ReadonlySet<string> | null
): void {
  for (const range of ranges.slice().reverse()) {
    next.timelineSegments = removeRangeFromSegments(next.timelineSegments, range, affected, continuousItemIds);
    next.subtitles = removeRangeFromSubtitles(next.subtitles, range);
    next.textOverlays = removeRangeFromTimed(next.textOverlays ?? [], range);
    next.shapeOverlays = removeRangeFromTimed(next.shapeOverlays ?? [], range);
    next.zoomEffects = removeRangeFromTimed(next.zoomEffects, range);
    next.speedEffects = removeRangeFromTimed(next.speedEffects, range);
    next.trimRange = removeRangeFromTrim(next.trimRange, range);
    next.markers = (next.markers ?? []).map((marker) => ({ ...marker, time: mapRippleTime(marker.time, range) }));
    next.lowerThird = removeRangeFromLowerThird(next.lowerThird ?? null, range);
    next.redactions = removeRangeFromRedactions(next.redactions ?? [], range);
    // Keyframes and framing points inside the cut go with it; later ones move up.
    const keep = (time: number) => time <= range.start || time >= range.end;
    next.keyframes = next.keyframes?.filter((key) => keep(key.time)).map((key) => ({ ...key, time: mapRippleTime(key.time, range) }));
    next.canvas = mapCanvasPoints(next.canvas, (points) => points.filter((point) => keep(point.time))
      .map((point) => ({ ...point, time: mapRippleTime(point.time, range) })));
  }
}

/** Applies a change to every shape's framing points. */
function mapCanvasPoints(
  canvas: EditorStateSnapshot["canvas"],
  change: (points: FramingPoint[]) => FramingPoint[]
): EditorStateSnapshot["canvas"] {
  if (!canvas) return canvas;
  const layouts = Object.fromEntries(Object.entries(canvas.layouts)
    .map(([shape, layout]) => [shape, layout ? { ...layout, points: change(layout.points) } : layout])) as typeof canvas.layouts;
  return { ...canvas, layouts };
}

function validateRedaction(redaction: Redaction, duration: number): void {
  if (!(redaction.end > redaction.start) || redaction.start < 0) throw new Error("A hidden area must end after it starts.");
  if (redaction.start > duration + 0.01) throw new Error("A hidden area must start inside the video.");
  if (redaction.x + redaction.width > 100.001 || redaction.y + redaction.height > 100.001) {
    throw new Error("A hidden area must stay inside the picture: x + width and y + height can be at most 100.");
  }
}

function removeRangeFromRedactions(redactions: Redaction[], range: TimelineRange): Redaction[] {
  return redactions.flatMap((redaction) => {
    const start = mapRippleTime(redaction.start, range);
    const end = mapRippleTime(redaction.end, range);
    if (end - start < 0.1) return [];
    const track = redaction.track?.filter((key) => key.time <= range.start || key.time >= range.end)
      .map((key) => ({ ...key, time: mapRippleTime(key.time, range) })) ?? null;
    return [{ ...redaction, start, end, track }];
  });
}

/**
 * Brings cut words back: each run of cut words returns to the timeline next to
 * the clip it was cut from, and everything after it moves later. Returns how
 * many runs came back.
 */
function restoreTranscriptWords(
  next: EditorStateSnapshot,
  transcript: Transcript,
  sentenceIds: ReadonlySet<string> | null,
  affected: Set<string>
): number {
  const wanted = (id: string) => !sentenceIds || sentenceIds.has(id);
  let restored = 0;
  for (let guard = 0; guard < 500; guard += 1) {
    const view = getTranscriptView(transcript, next.timelineSegments);
    const flat = transcript.sentences.flatMap((sentence, sentenceIndex) => sentence.words.map((word, wordIndex) => ({
      sentenceId: sentence.id, word, cut: view[sentenceIndex].words[wordIndex].start === null
    })));
    const target = flat.find((entry) => entry.cut && wanted(entry.sentenceId));
    if (!target) break;
    const pieces = getRecordingPieces(next.timelineSegments, transcript.itemId);
    const middle = (word: TranscriptWord) => (word.start + word.end) / 2;
    const ends = pieces.map((piece) => piece.sourceStart + piece.end - piece.start).filter((end) => end <= middle(target.word));
    const starts = pieces.map((piece) => piece.sourceStart).filter((start) => start >= middle(target.word));
    const gapStart = ends.length > 0 ? Math.max(...ends) : null;
    const gapEnd = starts.length > 0 ? Math.min(...starts) : null;
    const inGap = flat
      .filter((entry) => entry.cut && (gapStart === null || middle(entry.word) > gapStart) && (gapEnd === null || middle(entry.word) < gapEnd))
      .sort((a, b) => a.word.start - b.word.start);
    let first = inGap.indexOf(target);
    let last = first;
    while (first > 0 && wanted(inGap[first - 1].sentenceId)) first -= 1;
    while (last < inGap.length - 1 && wanted(inGap[last + 1].sentenceId)) last += 1;
    const from = first > 0
      ? (inGap[first - 1].word.end + inGap[first].word.start) / 2
      : gapStart ?? Math.max(0, inGap[first].word.start - transcriptCutPadding);
    const to = last < inGap.length - 1
      ? (inGap[last].word.end + inGap[last + 1].word.start) / 2
      : gapEnd ?? inGap[last].word.end + transcriptCutPadding;
    insertRecording(next, transcript.itemId, { from, to, gapStart, gapEnd }, affected);
    rebuildTranscriptSubtitles(next, transcript, new Set(inGap.slice(first, last + 1).map((entry) => entry.sentenceId)));
    restored += 1;
  }
  return restored;
}

/** Puts source time [from, to) of the recording (and the clips cut with it) back onto the timeline. */
function insertRecording(
  next: EditorStateSnapshot,
  itemId: string,
  range: { from: number; to: number; gapStart: number | null; gapEnd: number | null },
  affected: Set<string>
): void {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.03;
  const sourceEndOf = (segment: TimelineSegment) => segment.sourceStart + segment.end - segment.start;
  const pieces = getRecordingPieces(next.timelineSegments, itemId);
  const left = range.gapStart === null ? undefined : pieces.find((piece) => near(sourceEndOf(piece), range.gapStart!));
  const right = range.gapEnd === null ? undefined : pieces.find((piece) => near(piece.sourceStart, range.gapEnd!));
  if (!left && !right) throw new Error("Those words can't come back here: the clips around them have changed. Use Undo instead.");
  const at = left ? left.end : right!.start;
  const length = range.to - range.from;
  const music = new Set(next.backgroundAudioIds);
  // Clips recorded together were cut together: the mic and camera pieces next to the cut.
  const leftGroup = left ? next.timelineSegments.filter((segment) => !music.has(segment.itemId)
    && near(segment.end, at) && near(sourceEndOf(segment), sourceEndOf(left))) : [];
  const rightGroup = right ? next.timelineSegments.filter((segment) => !music.has(segment.itemId)
    && near(segment.start, at) && near(segment.sourceStart, right.sourceStart)) : [];
  const touchesLeft = left !== undefined && near(range.from, range.gapStart!);
  const touchesRight = right !== undefined && near(range.to, range.gapEnd!);
  const partnerOf = (segment: TimelineSegment) => rightGroup.find((other) =>
    other.itemId === segment.itemId && other.track === segment.track && other.lane === segment.lane);
  const removed = new Set<string>();
  const grown = new Map<string, TimelineSegment>();
  const added: TimelineSegment[] = [];
  if (touchesLeft) {
    for (const segment of leftGroup) {
      const partner = touchesRight ? partnerOf(segment) : undefined;
      if (partner) removed.add(partner.id);
      grown.set(segment.id, { ...segment, end: segment.end + length + (partner ? partner.end - partner.start : 0) });
    }
  } else if (touchesRight) {
    for (const segment of rightGroup) grown.set(segment.id, { ...segment, sourceStart: segment.sourceStart - length, end: segment.end + length });
  } else {
    for (const segment of leftGroup.length > 0 ? leftGroup : rightGroup) {
      added.push({ ...segment, id: `${segment.itemId}:segment-agent-${createRuntimeId()}`, start: at, end: at + length, sourceStart: range.from });
    }
  }
  next.timelineSegments = [
    ...next.timelineSegments.flatMap((segment): TimelineSegment[] => {
      if (removed.has(segment.id)) return [];
      const changed = grown.get(segment.id);
      if (changed) {
        affected.add(segment.id);
        return [changed];
      }
      if (segment.start >= at - 0.001) return [shiftSegment(segment, length)];
      // Music that a cut shortened plays on through the returned words.
      if (music.has(segment.itemId) && segment.end > at) return [{ ...segment, end: segment.end + length }];
      return [segment];
    }),
    ...added
  ].sort((a, b) => a.start - b.start);
  added.forEach((segment) => affected.add(segment.id));
  const grow = <T extends { start: number; end: number }>(item: T): T => item.start >= at - 0.001
    ? { ...item, start: item.start + length, end: item.end + length }
    : item.end > at ? { ...item, end: item.end + length } : item;
  next.subtitles = next.subtitles.map((subtitle) => {
    const moved = grow(subtitle);
    return subtitle.words && moved.start !== subtitle.start
      ? { ...moved, words: subtitle.words.map((word) => ({ ...word, start: word.start + length, end: word.end + length })) }
      : moved;
  });
  next.textOverlays = (next.textOverlays ?? []).map(grow);
  next.shapeOverlays = (next.shapeOverlays ?? []).map(grow);
  next.zoomEffects = next.zoomEffects.map(grow);
  next.speedEffects = next.speedEffects.map(grow);
  next.trimRange = {
    start: next.trimRange.start >= at ? next.trimRange.start + length : next.trimRange.start,
    end: next.trimRange.end >= at ? next.trimRange.end + length : next.trimRange.end
  };
  next.markers = (next.markers ?? []).map((marker) => marker.time >= at ? { ...marker, time: marker.time + length } : marker);
  next.lowerThird = next.lowerThird ? grow(next.lowerThird) : next.lowerThird;
  next.redactions = (next.redactions ?? []).map((redaction) => ({
    ...grow(redaction),
    track: redaction.track?.map((key) => key.time >= at ? { ...key, time: key.time + length } : key) ?? null
  }));
  next.keyframes = next.keyframes?.map((key) => key.time >= at ? { ...key, time: key.time + length } : key);
  next.canvas = mapCanvasPoints(next.canvas, (points) => points.map((point) => point.time >= at ? { ...point, time: point.time + length } : point));
  next.transitions = sanitizeClipTransitions(next.timelineSegments, next.transitions ?? []);
}

/** Subtitle lines for sentences whose words came back, from the transcript's words. */
function rebuildTranscriptSubtitles(next: EditorStateSnapshot, transcript: Transcript, sentenceIds: ReadonlySet<string>): void {
  const view = getTranscriptView(transcript, next.timelineSegments);
  for (const sentence of view) {
    if (!sentenceIds.has(sentence.id)) continue;
    const words = sentence.words.filter((word) => word.start !== null && word.end !== null)
      .map((word) => ({ start: word.start!, end: word.end!, text: word.text }));
    if (words.length === 0) continue;
    const line: SubtitleSegment = {
      id: sentence.id,
      start: words[0].start,
      end: Math.max(words[0].start + 0.1, words.at(-1)!.end),
      text: words.map((word) => word.text).join(" "),
      words
    };
    next.subtitles = [...next.subtitles.filter((subtitle) => subtitle.id !== sentence.id), line].sort((a, b) => a.start - b.start);
  }
}

function removeRangeFromLowerThird(lowerThird: LowerThird | null, range: TimelineRange): LowerThird | null {
  if (!lowerThird) return null;
  const start = mapRippleTime(lowerThird.start, range);
  const end = mapRippleTime(lowerThird.end, range);
  return end - start >= 0.25 ? { ...lowerThird, start, end } : null;
}

/**
 * Clean up cuts: music plays straight through, and a transition whose clips a
 * cut splits apart is dropped with a warning instead of failing the plan.
 */
function removeCleanupCuts(
  next: EditorStateSnapshot,
  cuts: TimelineRange[],
  affected: Set<string>,
  warnings: string[]
): void {
  removeRanges(next, normalizeRanges(cuts), affected, new Set(next.backgroundAudioIds));
  const transitions = next.transitions ?? [];
  const kept = sanitizeClipTransitions(next.timelineSegments, transitions);
  if (kept.length < transitions.length) {
    warnings.push(`${transitions.length - kept.length} transition(s) were removed because a cut split their clips.`);
  }
  next.transitions = kept;
}

function removeRangeFromSegments(
  segments: TimelineSegment[],
  range: TimelineRange,
  affected: Set<string>,
  continuousItemIds: ReadonlySet<string> | null = null
): TimelineSegment[] {
  const length = range.end - range.start;
  return segments.flatMap((segment): TimelineSegment[] => {
    if (segment.end <= range.start) return [segment];
    if (segment.start >= range.end) return [shiftSegment(segment, -length)];
    affected.add(segment.id);
    if (continuousItemIds?.has(segment.itemId)) {
      // Keep the clip playing without a jump: it just loses the cut's length.
      const overlap = Math.min(segment.end, range.end) - Math.max(segment.start, range.start);
      const start = Math.min(segment.start, range.start);
      const end = start + (segment.end - segment.start) - overlap;
      return end - start >= 0.1 ? [{ ...segment, start, end }] : [];
    }
    const leftDuration = Math.max(0, range.start - segment.start);
    const rightDuration = Math.max(0, segment.end - range.end);
    const result: TimelineSegment[] = [];
    if (leftDuration >= 0.1) result.push({ ...segment, end: range.start });
    if (rightDuration >= 0.1) result.push({
      ...segment,
      id: leftDuration >= 0.1 ? `${segment.itemId}:segment-agent-${createRuntimeId()}` : segment.id,
      start: range.start,
      end: range.start + rightDuration,
      sourceStart: segment.sourceStart + range.end - segment.start
    });
    return result;
  });
}

function removeRangeFromTimed<T extends { id: string; start: number; end: number }>(
  items: T[],
  range: TimelineRange
): T[] {
  const length = range.end - range.start;
  return items.flatMap((item): T[] => {
    if (item.end <= range.start) return [item];
    if (item.start >= range.end) return [{ ...item, start: item.start - length, end: item.end - length }];
    const start = Math.min(item.start, range.start);
    const end = Math.max(start, item.end - Math.min(length, Math.max(0, item.end - range.start)));
    return end - start >= 0.05 ? [{ ...item, start, end }] : [];
  });
}

function removeRangeFromSubtitles(items: SubtitleSegment[], range: TimelineRange): SubtitleSegment[] {
  return removeRangeFromTimed(items, range).map((subtitle) => {
    if (!subtitle.words) return subtitle;
    const words = subtitle.words.flatMap((word): SubtitleWord[] => {
      if (word.end <= range.start) return [word];
      if (word.start >= range.end) {
        return [{ ...word, start: word.start - (range.end - range.start), end: word.end - (range.end - range.start) }];
      }
      const start = Math.min(word.start, range.start);
      const end = Math.max(start, word.end - Math.min(range.end - range.start, Math.max(0, word.end - range.start)));
      return end - start >= 0.03 ? [{ ...word, start, end }] : [];
    });
    return { ...subtitle, words, text: words.length > 0 ? words.map((word) => word.text).join(" ") : subtitle.text };
  });
}

function shiftTimedAfter<T extends { start: number; end: number }>(items: T[], after: number, delta: number): T[] {
  return items.map((item) => item.start >= after ? { ...item, start: item.start + delta, end: item.end + delta } : item);
}

function removeRangeFromTrim(trim: TrimRange, range: TimelineRange): TrimRange {
  return { start: mapRippleTime(trim.start, range), end: mapRippleTime(trim.end, range) };
}

function shiftTrimAfter(trim: TrimRange, after: number, delta: number): TrimRange {
  return {
    start: trim.start >= after ? Math.max(0, trim.start + delta) : trim.start,
    end: trim.end >= after ? Math.max(0, trim.end + delta) : trim.end
  };
}

function mapRippleTime(time: number, range: TimelineRange): number {
  if (time <= range.start) return time;
  if (time >= range.end) return time - (range.end - range.start);
  return range.start;
}

function remapSubtitleItems(items: SubtitleSegment[], mappings: TimelineMapping[]): SubtitleSegment[] {
  return items.flatMap((item) => mappings.flatMap((mapping, mappingIndex): SubtitleSegment[] => {
    const start = Math.max(item.start, mapping.oldStart);
    const end = Math.min(item.end, mapping.oldEnd);
    if (end - start < 0.05) return [];
    const delta = mapping.newStart - mapping.oldStart;
    return [{
      ...item,
      id: mappingIndex === 0 ? item.id : `${item.id}-sequence-${mappingIndex}`,
      start: mapping.newStart + start - mapping.oldStart,
      end: mapping.newStart + end - mapping.oldStart,
      words: item.words?.filter((word) => word.end > start && word.start < end).map((word) => ({
        ...word,
        start: Math.max(start, word.start) + delta,
        end: Math.min(end, word.end) + delta
      }))
    }];
  }));
}

function remapLinkedAudio(segments: TimelineSegment[], mappings: TimelineMapping[]): TimelineSegment[] {
  return segments.flatMap((segment) => mappings.flatMap((mapping, mappingIndex): TimelineSegment[] => {
    const sourceTimelineStart = Math.max(segment.start, mapping.oldStart);
    const sourceTimelineEnd = Math.min(segment.end, mapping.oldEnd);
    if (sourceTimelineEnd - sourceTimelineStart < 0.1) return [];
    const start = mapping.newStart + sourceTimelineStart - mapping.oldStart;
    return [{
      ...segment,
      id: `${segment.id}-sequence-${mappingIndex}`,
      start,
      end: start + sourceTimelineEnd - sourceTimelineStart,
      sourceStart: segment.sourceStart + sourceTimelineStart - segment.start
    }];
  }));
}

function isProjectLinkedAudioId(itemId: string): boolean {
  return itemId.endsWith(":audio") || itemId.endsWith(":system-audio");
}

function shiftSegment(segment: TimelineSegment, delta: number): TimelineSegment {
  return { ...segment, start: Math.max(0, segment.start + delta), end: Math.max(0.1, segment.end + delta) };
}

function findSegmentIndex(state: EditorStateSnapshot, id: string): number {
  const index = state.timelineSegments.findIndex((item) => item.id === id);
  if (index < 0) throw new Error(`Unknown timeline clip "${id}".`);
  return index;
}

function validateTimeline(segments: TimelineSegment[]): void {
  for (const segment of segments) {
    if (!isTimelineSegment(segment) || segment.start < 0 || segment.end - segment.start < 0.1) {
      throw new Error(`Invalid timeline clip "${segment.id}".`);
    }
  }
  const videos = segments.filter((item) => item.track === "video").sort((a, b) => a.start - b.start);
  for (let index = 1; index < videos.length; index += 1) {
    if (videos[index].start < videos[index - 1].end - 0.01) {
      throw new Error(`Video clips "${videos[index - 1].id}" and "${videos[index].id}" overlap.`);
    }
  }
  const overlays = segments.filter((item) => item.track === "overlay").sort((a, b) => a.lane - b.lane || a.start - b.start);
  for (let index = 1; index < overlays.length; index += 1) {
    if (overlays[index].lane === overlays[index - 1].lane && overlays[index].start < overlays[index - 1].end - 0.01) {
      throw new Error(`Clips "${overlays[index - 1].id}" and "${overlays[index].id}" overlap on Video ${overlays[index].lane + 2}.`);
    }
  }
}

function isTimelineSegment(value: unknown): value is TimelineSegment {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const segment = value as Record<string, unknown>;
  return typeof segment.id === "string" && typeof segment.itemId === "string" &&
    (segment.track === "video" || segment.track === "audio" || segment.track === "overlay") && Number.isInteger(segment.lane) &&
    finite(segment.start) && finite(segment.end) && segment.end >= segment.start && finite(segment.sourceStart);
}

function requireRange(value: number, min: number, max: number, label: string): void {
  if (!finite(value) || value < min || value > max) throw new Error(`Invalid ${label}.`);
}

function gainDbToVolume(gainDb: number): number {
  return Math.round(Math.pow(10, gainDb / 20) * 10000) / 100;
}

function createRuntimeId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
