/**
 * FFmpeg integration: resolving the bundled binary (asar-unpacked), remuxing
 * chunked WebM recordings so they seek, converting mic/system audio to WAV,
 * and running the export encode.
 */
import { spawn } from "node:child_process";
import { createKeyframeExpression } from "./keyframe-expression";
import { appendOverlayFilters } from "./overlay-filters";
import {
  appendFrameCameraLayer,
  appendStageFilters,
  createWindowsExpression,
  getFrameCameraPosition,
  getScreenRect,
  type TimelineCompositionLayout
} from "./layout-filters";
import { existsSync } from "node:fs";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import ffmpegStatic from "ffmpeg-static";
import { createChapterMetadata } from "../shared/editor-domain/chapters";
import type { Chapter } from "../shared/editor-domain/chapters";
import type {
  ExportFrameRate,
  ExportQuality,
  ExportResolution,
  ExportShape,
  ExportVideoFormat
} from "../shared/types";
import { loadFontMetrics, measureTextWidth, wrapTextToWidth } from "./font-metrics";
import { writeShapeFrames } from "./shape-raster";
import { writeClickFrames, type ClickStyle } from "./click-raster";
import { getContrastTextColor, getShapeTextSize, shapeEntranceSeconds } from "../shared/editor-domain/shapes";
import { duckAttackSeconds, duckReleaseSeconds } from "../shared/editor-domain/audio-cleanup";
import type { ColorStages } from "../shared/editor-domain/color";
import type { ShapeOverlay } from "../shared/editor-domain";
import { resolveOverlayFont } from "./overlay-fonts";
import {
  calculateExportPercent,
  calculateExportTimeoutMs,
  parseFfmpegProgressSeconds
} from "./ffmpeg-progress";

export interface ExportProcessControl {
  signal?: AbortSignal;
  onProgress?: (percent: number, message?: string) => void;
}

export interface ExportVideoJob {
  videoPath: string;
  audioTracks: Array<{ path: string; volume: number }>;
  outputPath: string;
  format: ExportVideoFormat;
  resolution: ExportResolution;
  trimStart: number;
  trimEnd: number | null;
  sourceAudioVolume: number;
  preserveSourceAudio: boolean;
  subtitlePath?: string | null;
  /** Timeline text overlays, already rebased to output time. */
  textOverlays?: TimelineCompositionTextOverlay[];
  frameRate?: ExportFrameRate;
  quality?: ExportQuality;
  shape?: ExportShape;
}

export interface TimelineCompositionVideoSegment {
  id?: string;
  path: string;
  kind: "video" | "image";
  start: number;
  end: number;
  sourceStart: number;
  volume: number;
  hasAudio: boolean;
  treatment?: TimelineCompositionAudioTreatment;
  /** Colour and looks for this clip's picture. */
  color?: TimelineCompositionColor;
}

export interface TimelineCompositionColor {
  stages: ColorStages;
  lutPath?: string | null;
}

/** What the export does to one clip's sound (Clean up audio). */
export interface TimelineCompositionAudioTreatment {
  /** FFmpeg afftdn: how much to take off, and the file's noise floor, in dB. */
  denoise?: { reduction: number; floor: number };
  /** Levels just this clip to this many LUFS. */
  level?: number;
  /** Background music: drops while someone talks (job.ducking). */
  duck?: boolean;
}

export interface TimelineCompositionTransition {
  fromSegmentId: string;
  toSegmentId: string;
  type: "crossfade" | "fade-black" | "slide-left" | "wipe-left";
  duration: number;
}

export interface TimelineCompositionZoomEffect {
  start: number;
  end: number;
  speed: "slow" | "medium" | "fast";
  easing?: "linear" | "ease-in" | "ease-out" | "ease-in-out" | "custom";
  bezier?: [number, number, number, number];
  scale: number;
  targetX: number;
  targetY: number;
}

export interface TimelineCompositionSpeedEffect {
  start: number;
  end: number;
  rate: 1 | 2 | 3 | 4 | 5;
}

/**
 * A recorded click, in timeline seconds, at a point in percent of the screen
 * video. pictureAspect places it through the letterboxing, as hidden areas are.
 */
export interface TimelineCompositionClick {
  time: number;
  x: number;
  y: number;
  pictureAspect: number | null;
}

export interface TimelineCompositionTextOverlay {
  start: number;
  end: number;
  text: string;
  x: number;
  y: number;
  size: number;
  color: string;
  fontFamily?: "sans" | "rounded" | "serif" | "mono";
  opacity?: number;
  weight: 400 | 600 | 700 | 800;
  animation: "none" | "fade" | "pop" | "slide-up";
  /** Off for text drawn on a shape (step numbers, callouts). */
  shadow?: boolean;
  /** Off keeps the text on one line, as a callout shows it. */
  wrap?: boolean;
  /** Keyframes on the output clock: x/y move the centre, scale the size, opacity fades. */
  motion?: import("./keyframe-expression").TextMotion;
  /** Entrance length; by default up to 0.4 s, less for very short overlays. */
  ramp?: number;
}

/** A shape, already retimed to the output, with its step number. */
export type TimelineCompositionShape = ShapeOverlay & { stepNumber?: number };

export interface TimelineCompositionAudioSegment {
  path: string;
  start: number;
  end: number;
  sourceStart: number;
  volume: number;
  treatment?: TimelineCompositionAudioTreatment;
}

export interface TimelineCompositionJob {
  videoSegments: TimelineCompositionVideoSegment[];
  audioSegments: TimelineCompositionAudioSegment[];
  outputPath: string;
  format: ExportVideoFormat;
  resolution: ExportResolution;
  trimStart: number;
  trimEnd: number | null;
  subtitlePath?: string | null;
  /** Subtitle files muxed in as switchable tracks (mov_text in MP4 / MOV, WebVTT in WebM). */
  subtitleTracks?: Array<{ path: string; language: string; title: string }>;
  transitions?: TimelineCompositionTransition[];
  zoomEffects?: TimelineCompositionZoomEffect[];
  speedEffects?: TimelineCompositionSpeedEffect[];
  /** Levels the finished mix to this many LUFS. */
  loudnessTarget?: number | null;
  /** Music clips with treatment.duck drop by `amount` dB over these timeline ranges. */
  ducking?: { amount: number; ranges: Array<{ start: number; end: number }> } | null;
  shapes?: TimelineCompositionShape[];
  /**
   * For a 9:16, 1:1 or 4:5 frame: fill it with a window of the 16:9 picture
   * (`window` is its share of the width) whose left edge moves between points
   * (share of the width, output seconds), gliding over `smoothing` seconds.
   * Without it a narrower frame shows the whole picture over a blurred fill.
   */
  framing?: { window: number; points: Array<{ time: number; value: number }>; smoothing: number } | null;
  /** Recorded clicks, drawn before zoom and speed so the effect moves with the picture. */
  clicks?: { style: ClickStyle; items: TimelineCompositionClick[] } | null;
  /** Clips on Video 2 and above, back to front, on the output clock. */
  overlays?: import("./overlay-filters").TimelineCompositionOverlay[];
  /** Background, screen frame and camera, as the preview lays them out. */
  layout?: TimelineCompositionLayout | null;
  textOverlays?: TimelineCompositionTextOverlay[];
  frameRate?: ExportFrameRate;
  quality?: ExportQuality;
  shape?: ExportShape;
  /** Chapters in output time, written into MP4, MOV and WebM files. */
  chapters?: Chapter[];
  /** An image pinned to a corner of the finished frame. */
  watermark?: TimelineCompositionWatermark;
  /** A name card in the lower-left corner, in output time. */
  lowerThird?: TimelineCompositionLowerThird;
  /** Hidden areas in timeline time, boxes in percent of the clip's picture. */
  redactions?: TimelineCompositionRedaction[];
}

export interface TimelineCompositionRedaction {
  start: number;
  end: number;
  x: number;
  y: number;
  width: number;
  height: number;
  style: "blur" | "pixelate" | "solid";
  strength: number;
  /** Box corner over time: timeline seconds, percent of the picture. */
  track?: Array<{ time: number; x: number; y: number }> | null;
  /** Width / height of the clip's picture, which is letterboxed into the frame. */
  pictureAspect?: number | null;
}

/** Puts a percent box into frame pixels, through the clip's letterboxing. */
export function placeRedaction(
  redaction: TimelineCompositionRedaction,
  frameWidth: number,
  frameHeight: number
): TimelineCompositionRedaction {
  const aspect = redaction.pictureAspect && redaction.pictureAspect > 0 ? redaction.pictureAspect : frameWidth / frameHeight;
  const pictureWidth = Math.min(frameWidth, frameHeight * aspect);
  const pictureHeight = pictureWidth / aspect;
  const left = (frameWidth - pictureWidth) / 2;
  const top = (frameHeight - pictureHeight) / 2;
  const toX = (value: number) => left + value / 100 * pictureWidth;
  const toY = (value: number) => top + value / 100 * pictureHeight;
  return {
    ...redaction,
    x: toX(redaction.x),
    y: toY(redaction.y),
    width: redaction.width / 100 * pictureWidth,
    height: redaction.height / 100 * pictureHeight,
    track: redaction.track?.map((key) => ({ time: key.time, x: toX(key.x), y: toY(key.y) })) ?? null
  };
}

export interface TimelineCompositionLowerThird {
  start: number;
  end: number;
  name: string;
  role: string;
  color: string;
  fontFamily?: "sans" | "rounded" | "serif" | "mono";
}

export interface TimelineCompositionWatermark {
  path: string;
  corner: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  opacity: number;
  size: number;
}

/** Formats whose containers carry chapters. */
export function formatSupportsChapters(format: ExportVideoFormat): boolean {
  return format === "mp4" || format === "mov" || format === "webm";
}

type CompositionPiece = {
  inputIndex: number;
  duration: number;
  gap: boolean;
  segment?: TimelineCompositionVideoSegment;
};

// ffmpeg-static reports a path inside app.asar, but asar archives are files,
// so spawning from them fails with ENOTDIR. The binary is asarUnpack'ed next
// to the archive; point at that copy when packaged.
export function toUnpackedPath(binaryPath: string): string {
  return binaryPath.replace(/([/\\])app\.asar([/\\])/, "$1app.asar.unpacked$2");
}

function resolveBundledBinaryPath(binaryPath: string, binaryName: string): string {
  const unpackedPath = toUnpackedPath(binaryPath);

  if (unpackedPath !== binaryPath && !existsSync(unpackedPath)) {
    throw new Error(
      `${binaryName} was resolved inside app.asar, but the unpacked binary was not found at "${unpackedPath}". Check the electron-builder asarUnpack configuration.`
    );
  }

  return unpackedPath;
}

export function resolveFfmpegPath(): string {
  if (!ffmpegStatic) {
    throw new Error("No FFmpeg binary is available for this platform.");
  }

  return resolveBundledBinaryPath(ffmpegStatic, "FFmpeg");
}

// MediaRecorder writes a headerless chunk stream: no duration, no seek cues.
// A stream-copy remux rewrites the container so <video> elements can report a
// finite duration and seek reliably. The original file is replaced in place.
export async function remuxWebm(filePath: string): Promise<void> {
  const inputStats = await fs.stat(filePath).catch(() => null);

  if (!inputStats || inputStats.size === 0) {
    return;
  }

  const tempPath = `${filePath}.remux.webm`;

  try {
    await runProcess(resolveFfmpegPath(), ["-y", "-i", filePath, "-c", "copy", tempPath]);

    const outputStats = await fs.stat(tempPath).catch(() => null);
    if (!outputStats || outputStats.size === 0) {
      throw new Error("Remuxing produced an empty file.");
    }

    await fs.rename(tempPath, filePath);
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

// A PCM WAV header is ~44 bytes; a track carrying any real audio is far larger
// (48 kHz stereo 16-bit is ~192 KB/s). When a captured stream produced no
// samples (e.g. a system-audio loopback track the OS opened but never fed),
// ffmpeg still writes a header-only WAV. Registering that as a playable track
// makes the editor fail with "no supported sources", so treat it as no audio.
const minimumMeaningfulWavBytes = 1024;

export async function convertWebmAudioToWav(inputPath: string, outputPath: string): Promise<number> {
  const inputStats = await fs.stat(inputPath).catch(() => null);

  if (!inputStats || inputStats.size === 0) {
    return 0;
  }

  await runProcess(resolveFfmpegPath(), [
    "-y",
    "-i",
    inputPath,
    "-vn",
    "-acodec",
    "pcm_s16le",
    "-ar",
    "48000",
    "-ac",
    "2",
    outputPath
  ]);

  const outputStats = await fs.stat(outputPath).catch(() => null);
  const bytes = outputStats?.size ?? 0;

  if (bytes < minimumMeaningfulWavBytes) {
    await fs.rm(outputPath, { force: true }).catch(() => undefined);
    return 0;
  }

  return bytes;
}

export async function exportVideo(
  job: ExportVideoJob,
  control: ExportProcessControl = {}
): Promise<number> {
  const outputDuration =
    job.trimEnd && job.trimEnd > job.trimStart ? job.trimEnd - job.trimStart : null;
  const durationSeconds = outputDuration ?? (await probeMediaDurationMs(job.videoPath) ?? 0) / 1000;

  if (canStreamCopy(job)) {
    await runProcess(resolveFfmpegPath(), [
      "-y",
      "-i",
      job.videoPath,
      "-map",
      "0",
      "-c",
      "copy",
      "-movflags",
      "+faststart",
      job.outputPath
    ], { ...control, durationSeconds });
    return (await fs.stat(job.outputPath)).size;
  }

  const args: string[] = ["-y"];

  addInput(args, job.videoPath, job.trimStart);

  for (const track of job.audioTracks) {
    addInput(args, track.path, job.trimStart);
  }

  if (outputDuration) {
    args.push("-t", formatFfmpegNumber(outputDuration));
  }

  const audioOnly = job.format === "mp3";
  const sourceSize = job.textOverlays?.length && job.resolution === "source"
    ? await probeMediaSize(job.videoPath)
    : null;
  const videoFilter = audioOnly ? "" : createVideoFilter(
    job.resolution,
    job.subtitlePath,
    job.textOverlays,
    sourceSize,
    { format: job.format, shape: job.shape, frameRate: job.frameRate }
  );
  const sourceHasAudio = job.preserveSourceAudio && await mediaHasAudio(job.videoPath);
  const audioInputs = job.format === "gif" ? [] : [
    ...(sourceHasAudio
      ? [{ inputIndex: 0, volume: job.sourceAudioVolume }]
      : []),
    ...job.audioTracks.map((track, index) => ({ inputIndex: index + 1, volume: track.volume }))
  ];
  if (audioOnly && audioInputs.length === 0) {
    throw new Error("This video has no sound to export as audio.");
  }
  const videoMap = audioOnly ? [] : ["-map", "0:v:0"];

  if (audioInputs.length > 1) {
    const audioFilters = audioInputs
      .map((input, index) =>
        `[${input.inputIndex}:a]volume=${formatFfmpegNumber(clampVolume(input.volume))}[a${index}]`
      )
      .join(";");
    const mixInputs = audioInputs.map((_input, index) => `[a${index}]`).join("");
    args.push(
      "-filter_complex",
      `${audioFilters};${mixInputs}amix=inputs=${audioInputs.length}:duration=longest:dropout_transition=0:normalize=0[aout]`,
      ...videoMap,
      "-map",
      "[aout]"
    );
  } else if (audioInputs.length === 1) {
    const input = audioInputs[0];
    args.push(
      ...videoMap,
      "-map",
      `${input.inputIndex}:a${input.inputIndex === 0 ? "?" : ":0"}`,
      "-af",
      `volume=${formatFfmpegNumber(clampVolume(input.volume))}`
    );
  } else {
    args.push("-map", "0:v:0");
    args.push("-an");
  }

  if (videoFilter) {
    args.push("-vf", videoFilter);
  }

  const frame = getOutputDimensions(job.resolution, job.format, job.shape);
  args.push(
    ...await createCodecArgs(job.format, job.quality, frame, getOutputFrameRate(job.format, job.frameRate)),
    job.outputPath
  );
  await runProcess(resolveFfmpegPath(), args, {
    ...control,
    durationSeconds
  });

  const outputStats = await fs.stat(job.outputPath);
  return outputStats.size;
}

/** Render the saved timeline, including reordered clips, gaps and delayed audio. */
export async function exportTimelineComposition(
  job: TimelineCompositionJob,
  control: ExportProcessControl = {}
): Promise<number> {
  const videoSegments = [...job.videoSegments].sort((a, b) => a.start - b.start);
  if (videoSegments.length === 0) throw new Error("The timeline has no video clips to export.");
  const timelineEnd = videoSegments.reduce((max, item) => Math.max(max, item.end), 0);
  const frame = getOutputDimensions(job.resolution, job.format, job.shape) ?? [1920, 1080];
  // The edit is composed as a 16:9 picture as wide as the frame, then placed
  // in the frame. For a 16:9 export the two are the same size. A cropping
  // shape composes it as tall as the frame instead (up to 1080 high) and
  // takes a window from it.
  const framing = job.framing && frame[0] * 9 < frame[1] * 16 ? job.framing : null;
  const [stageWidth, stageHeight] = framing ? getCropContentDimensions(frame) : getContentDimensions(frame);
  const fps = getOutputFrameRate(job.format, job.frameRate);
  const audioOnly = job.format === "mp3";
  // With a layout, the main clips are composed at the screen frame's size and
  // laid on the background afterwards; text, shapes and Video 2 sit on the
  // whole frame (the stage).
  const layout = audioOnly ? null : job.layout ?? null;
  const screenRect = layout ? getScreenRect(layout.screen, stageWidth, stageHeight) : null;
  const [width, height] = screenRect ? [screenRect.width, screenRect.height] : [stageWidth, stageHeight];
  const args: string[] = ["-y"];
  const pieces: CompositionPiece[] = [];
  let inputIndex = 0;
  let cursor = 0;
  for (const segment of videoSegments) {
    if (segment.start > cursor + 0.01) {
      const duration = segment.start - cursor;
      args.push("-f", "lavfi", "-t", formatFfmpegNumber(duration), "-i", `color=c=black:s=${width}x${height}:r=${fps}`);
      pieces.push({ inputIndex: inputIndex++, duration, gap: true });
    }
    const duration = segment.end - segment.start;
    if (segment.kind === "image") {
      args.push("-loop", "1", "-t", formatFfmpegNumber(duration), "-i", segment.path);
    } else {
      if (segment.sourceStart > 0) args.push("-ss", formatFfmpegNumber(segment.sourceStart));
      args.push("-t", formatFfmpegNumber(duration), "-i", segment.path);
    }
    pieces.push({ inputIndex: inputIndex++, duration, gap: false, segment });
    cursor = Math.max(cursor, segment.end);
  }
  if (cursor < timelineEnd) {
    const duration = timelineEnd - cursor;
    args.push("-f", "lavfi", "-t", formatFfmpegNumber(duration), "-i", `color=c=black:s=${width}x${height}:r=${fps}`);
    pieces.push({ inputIndex: inputIndex++, duration, gap: true });
  }

  const transitions = job.transitions ?? [];
  const audioInputs: Array<{
    inputIndex: number;
    start: number;
    duration: number;
    volume: number;
    fadeIn: number;
    fadeOut: number;
    treatment?: TimelineCompositionAudioTreatment;
  }> = [];
  for (let pieceIndex = 0; pieceIndex < pieces.length; pieceIndex += 1) {
    const piece = pieces[pieceIndex];
    if (!piece.gap && piece.segment?.hasAudio) {
      audioInputs.push({
        inputIndex: piece.inputIndex,
        start: piece.segment.start,
        duration: piece.duration,
        volume: piece.segment.volume,
        fadeIn: (getTransitionBetween(pieces[pieceIndex - 1], piece, transitions)?.duration ?? 0) / 2,
        fadeOut: (getTransitionBetween(piece, pieces[pieceIndex + 1], transitions)?.duration ?? 0) / 2,
        treatment: piece.segment.treatment
      });
    }
  }
  for (const segment of job.audioSegments) {
    const duration = segment.end - segment.start;
    if (segment.sourceStart > 0) args.push("-ss", formatFfmpegNumber(segment.sourceStart));
    args.push("-t", formatFfmpegNumber(duration), "-i", segment.path);
    audioInputs.push({ inputIndex: inputIndex++, start: segment.start, duration, volume: segment.volume, fadeIn: 0, fadeOut: 0, treatment: segment.treatment });
  }

  const filters: string[] = [];
  let shapeDirectory: string | null = null;
  const trimEnd = job.trimEnd && job.trimEnd > job.trimStart ? job.trimEnd : timelineEnd;
  const sourceDuration = Math.max(0.1, trimEnd - job.trimStart);
  const speedRegions = createSpeedRegions(job.speedEffects ?? [], job.trimStart, trimEnd);
  // An audio-only export never touches the picture: FFmpeg skips decoding the
  // video streams nothing in the graph reads.
  if (!audioOnly) {
    appendTransitionVideoFilters(filters, pieces, transitions, width, height, fps, layout?.screen.fit ?? "contain");
    const zoomEffects = clipZoomEffects(job.zoomEffects ?? [], job.trimStart, trimEnd);
    let timelineVideo = "vcat";
    // The preview places hidden areas and clicks in percent of the screen's
    // frame. A filled frame crops the picture to fit, so the frame is what
    // the percentages measure, not the letterboxed picture.
    const fillsFrame = layout?.screen.fit === "cover";
    if (job.redactions?.length) {
      appendRedactionFilters(filters, timelineVideo, "vhidden", job.redactions.map((redaction) =>
        placeRedaction(fillsFrame ? { ...redaction, pictureAspect: null } : redaction, width, height)), height);
      timelineVideo = "vhidden";
    }
    if (job.clicks?.items.length) {
      shapeDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-shapes-"));
      const clicks = fillsFrame ? job.clicks.items.map((click) => ({ ...click, pictureAspect: null })) : job.clicks.items;
      timelineVideo = await appendClickFilters(filters, args, timelineVideo, job.clicks.style, clicks, width, height, fps, shapeDirectory, () => inputIndex++);
    }
    filters.push(`[${timelineVideo}]trim=start=${formatFfmpegNumber(job.trimStart)}:end=${formatFfmpegNumber(trimEnd)},setpts=PTS-STARTPTS[vtrim]`);
    let videoLabel = "vtrim";
    // With a layout the zoom enlarges the framed screen over the stage, as
    // the preview does; without one it zooms the whole picture.
    if (zoomEffects.length > 0 && !layout) {
      appendZoomVideoFilter(filters, videoLabel, "vzoom", zoomEffects, width, height);
      videoLabel = "vzoom";
    }
    let frameCamera: { label: string; x: number; y: number; enable: string } | null = null;
    if (layout) {
      shapeDirectory ??= await fs.mkdtemp(path.join(os.tmpdir(), "ovc-shapes-"));
      const zoom = zoomEffects.length > 0
        ? (input: string, output: string, origin: { x: (expression: string) => string; y: (expression: string) => string }) =>
          appendZoomVideoFilter(filters, input, output, zoomEffects, stageWidth, stageHeight, origin)
        : undefined;
      videoLabel = await appendStageFilters(filters, args, videoLabel, layout, stageWidth, stageHeight, fps, sourceDuration, shapeDirectory, () => inputIndex++, zoom);
      const camera = layout.camera;
      if (camera?.placement.on === "frame") {
        const cameraLayer = await appendFrameCameraLayer(filters, args, camera, frame, fps, sourceDuration, shapeDirectory, () => inputIndex++);
        if (cameraLayer) {
          let label = cameraLayer;
          if (speedRegions.some((region) => region.rate !== 1)) {
            appendSpeedVideoFilters(filters, cameraLayer, "fcamspeed", speedRegions, "fcspeed");
            label = "fcamspeed";
          }
          frameCamera = { label, ...getFrameCameraPosition(camera.placement.region, frame), enable: createWindowsExpression(camera.outputWindows) };
        }
      }
    }
    if (speedRegions.some((region) => region.rate !== 1)) {
      appendSpeedVideoFilters(filters, videoLabel, "vspeed", speedRegions);
      videoLabel = "vspeed";
    }
    if (job.overlays?.length) {
      shapeDirectory ??= await fs.mkdtemp(path.join(os.tmpdir(), "ovc-shapes-"));
      videoLabel = await appendOverlayFilters(filters, args, videoLabel, job.overlays, stageWidth, stageHeight, fps, shapeDirectory, () => inputIndex++);
    }
    if (job.shapes?.length) {
      shapeDirectory ??= await fs.mkdtemp(path.join(os.tmpdir(), "ovc-shapes-"));
      videoLabel = await appendShapeFilters(filters, args, videoLabel, job.shapes, stageWidth, stageHeight, fps, shapeDirectory, () => inputIndex++);
    }
    if (job.textOverlays?.length) {
      appendTextOverlayFilters(filters, videoLabel, "vtext", job.textOverlays, stageWidth, stageHeight);
      videoLabel = "vtext";
    }
    let watermarkLabel: string | null = null;
    if (job.watermark) {
      // One still frame; overlay keeps showing it for the whole video.
      args.push("-i", job.watermark.path);
      const watermarkInput = inputIndex++;
      filters.push(createWatermarkSourceFilter(watermarkInput, job.watermark, frame[0], "wmimg"));
      watermarkLabel = "wmimg";
    }
    const finishing = createFinishingFilters({
      content: [stageWidth, stageHeight],
      frame,
      framing: framing ? createFramingCrop(framing, stageWidth, stageHeight) : null,
      frameCamera,
      subtitlePath: job.subtitlePath,
      fps,
      gif: job.format === "gif",
      watermark: watermarkLabel && job.watermark
        ? { label: watermarkLabel, corner: job.watermark.corner, margin: getWatermarkMargin(frame[0]) }
        : null,
      lowerThird: job.lowerThird ?? null
    });
    filters.push(`[${videoLabel}]${finishing.length > 0 ? finishing.join(",") : "null"}[vout]`);
  }
  // A GIF has no sound, so its audio is never mixed.
  const withAudio = job.format !== "gif";

  const audioLabels: string[] = [];
  if (withAudio) audioInputs.forEach((input, index) => {
    const delay = Math.max(0, Math.round(input.start * 1000));
    const label = `a${index}`;
    // Every clip edge gets at least a few milliseconds of fade so cuts, such
    // as the ones Clean up makes between words, never click.
    const edge = getDeclickFadeSeconds(input.duration);
    const fadeInSeconds = Math.max(input.fadeIn, edge);
    const fadeOutSeconds = Math.max(input.fadeOut, edge);
    const fadeIn = fadeInSeconds > 0 ? `,afade=t=in:st=0:d=${formatFfmpegNumber(fadeInSeconds)}` : "";
    const fadeOut = fadeOutSeconds > 0
      ? `,afade=t=out:st=${formatFfmpegNumber(Math.max(0, input.duration - fadeOutSeconds))}:d=${formatFfmpegNumber(fadeOutSeconds)}`
      : "";
    const cleanup = createAudioCleanupFilters(input.treatment);
    const duck = input.treatment?.duck && job.ducking
      ? createDuckFilter(job.ducking.ranges, job.ducking.amount, input.start, input.start + input.duration)
      : "";
    filters.push(`[${input.inputIndex}:a:0]atrim=duration=${formatFfmpegNumber(input.duration)},asetpts=PTS-STARTPTS${cleanup},volume=${formatFfmpegNumber(clampVolume(input.volume))}${fadeIn}${fadeOut},adelay=${delay}:all=1${duck}[${label}]`);
    audioLabels.push(`[${label}]`);
  });
  if (audioLabels.length > 0) {
    filters.push(`${audioLabels.join("")}amix=inputs=${audioLabels.length}:duration=longest:dropout_transition=0:normalize=0[amix]`);
    filters.push(`[amix]atrim=start=${formatFfmpegNumber(job.trimStart)}:end=${formatFfmpegNumber(trimEnd)},asetpts=PTS-STARTPTS[atrim]`);
    const levelled = job.loudnessTarget != null;
    const mixed = levelled ? "amixed" : "aout";
    if (speedRegions.some((region) => region.rate !== 1)) {
      appendSpeedAudioFilters(filters, "atrim", mixed, speedRegions);
    } else {
      filters.push(`[atrim]anull[${mixed}]`);
    }
    if (levelled) {
      // loudnorm works at 192 kHz; bring it back to a normal rate.
      filters.push(`[amixed]loudnorm=I=${formatFfmpegNumber(job.loudnessTarget!)}:TP=-1.5:LRA=11,aresample=48000[aout]`);
    }
  }

  if (audioOnly && audioLabels.length === 0) {
    throw new Error("This video has no sound to export as audio.");
  }
  // Chapters come from an FFMETADATA file read as one more input.
  let chapterFile: string | null = null;
  let chapterInput = -1;
  if (job.chapters?.length && formatSupportsChapters(job.format)) {
    chapterFile = path.join(os.tmpdir(), `ovc-chapters-${randomUUID()}.txt`);
    await fs.writeFile(chapterFile, createChapterMetadata(job.chapters), "utf8");
    chapterInput = inputIndex++;
    args.push("-f", "ffmetadata", "-i", chapterFile);
  }
  const tracks = !audioOnly && job.format !== "gif" ? job.subtitleTracks ?? [] : [];
  const trackInputs = tracks.map((track) => {
    args.push("-i", track.path);
    return inputIndex++;
  });
  args.push("-filter_complex", filters.join(";"));
  if (!audioOnly) args.push("-map", "[vout]");
  if (audioLabels.length > 0) args.push("-map", "[aout]"); else args.push("-an");
  if (chapterInput >= 0) args.push("-map_chapters", String(chapterInput));
  trackInputs.forEach((input) => args.push("-map", `${input}:s:0`));
  if (tracks.length > 0) {
    args.push("-c:s", job.format === "webm" ? "webvtt" : "mov_text");
    tracks.forEach((track, index) => args.push(
      `-metadata:s:s:${index}`, `language=${track.language}`,
      `-metadata:s:s:${index}`, `title=${track.title}`
    ));
    // The first track shows by default.
    args.push("-disposition:s:0", "default");
  }
  const outputDuration = speedRegions.reduce(
    (total, region) => total + (region.end - region.start) / region.rate,
    0
  ) || sourceDuration;
  args.push(
    ...await createCodecArgs(job.format, job.quality, frame, fps),
    "-t",
    formatFfmpegNumber(Math.max(0.1, outputDuration)),
    job.outputPath
  );
  try {
    await runProcess(resolveFfmpegPath(), args, {
      ...control,
      durationSeconds: outputDuration
    });
  } finally {
    if (chapterFile) await fs.rm(chapterFile, { force: true }).catch(() => undefined);
    if (shapeDirectory) await fs.rm(shapeDirectory, { recursive: true, force: true }).catch(() => undefined);
  }
  return (await fs.stat(job.outputPath)).size;
}

type RelativeSpeedRegion = { start: number; end: number; rate: 1 | 2 | 3 | 4 | 5 };
type RelativeZoomEffect = TimelineCompositionZoomEffect & { start: number; end: number };

/** Split a trimmed timeline into contiguous normal/speed regions. */
function createSpeedRegions(
  effects: TimelineCompositionSpeedEffect[],
  trimStart: number,
  trimEnd: number
): RelativeSpeedRegion[] {
  const duration = Math.max(0, trimEnd - trimStart);
  const clipped = effects
    .map((effect) => ({
      start: Math.max(0, effect.start - trimStart),
      end: Math.min(duration, effect.end - trimStart),
      rate: effect.rate
    }))
    .filter((effect) => effect.end - effect.start >= 0.01)
    .sort((a, b) => a.start - b.start);
  const regions: RelativeSpeedRegion[] = [];
  let cursor = 0;
  for (const effect of clipped) {
    if (effect.start > cursor + 0.001) regions.push({ start: cursor, end: effect.start, rate: 1 });
    regions.push({ start: Math.max(cursor, effect.start), end: effect.end, rate: effect.rate });
    cursor = Math.max(cursor, effect.end);
  }
  if (cursor < duration - 0.001) regions.push({ start: cursor, end: duration, rate: 1 });
  return regions.length > 0 ? regions : [{ start: 0, end: duration, rate: 1 }];
}

function clipZoomEffects(
  effects: TimelineCompositionZoomEffect[],
  trimStart: number,
  trimEnd: number
): RelativeZoomEffect[] {
  const duration = Math.max(0, trimEnd - trimStart);
  return effects.map((effect) => ({
    ...effect,
    start: Math.max(0, effect.start - trimStart),
    end: Math.min(duration, effect.end - trimStart)
  })).filter((effect) => effect.end - effect.start >= 0.01);
}

/** Dynamic scale + fixed crop reproduces the editor's focus-point zoom. */
function appendZoomVideoFilter(
  filters: string[],
  inputLabel: string,
  outputLabel: string,
  effects: RelativeZoomEffect[],
  width: number,
  height: number,
  /** Moves the zoom's centre (percent of the screen) onto a larger picture, in percent of that picture. */
  origin?: { x: (expression: string) => string; y: (expression: string) => string }
): void {
  const strengthTerms = effects.map(createZoomStrengthExpression);
  const scale = `1${effects.map((effect, index) => `+(${strengthTerms[index]})*${formatFfmpegNumber(effect.scale - 1)}`).join("")}`;
  const screenX = `50${effects.map((effect, index) => `+(${strengthTerms[index]})*${formatFfmpegNumber(effect.targetX - 50)}`).join("")}`;
  const screenY = `50${effects.map((effect, index) => `+(${strengthTerms[index]})*${formatFfmpegNumber(effect.targetY - 50)}`).join("")}`;
  const originX = origin ? origin.x(screenX) : screenX;
  const originY = origin ? origin.y(screenY) : screenY;
  const scaledWidth = `trunc(${width}*(${scale})/2)*2`;
  const scaledHeight = `trunc(${height}*(${scale})/2)*2`;
  // crop's in_w / in_h keep the size of the first frame, before any zoom, so
  // the offset comes from the same expression as the scaled size.
  filters.push(
    `[${inputLabel}]scale=w='${scaledWidth}':h='${scaledHeight}':eval=frame,` +
    `crop=${width}:${height}:x='(${scaledWidth}-${width})*((${originX})/100)':y='(${scaledHeight}-${height})*((${originY})/100)'[${outputLabel}]`
  );
}

function createZoomStrengthExpression(effect: RelativeZoomEffect): string {
  const duration = effect.end - effect.start;
  const rampBySpeed = { slow: 1.6, medium: 1.1, fast: 0.45 } as const;
  const ramp = Math.max(0.01, Math.min(rampBySpeed[effect.speed], duration / 2));
  const raw = `min(1,min(max(0,(t-${formatFfmpegNumber(effect.start)})/${formatFfmpegNumber(ramp)}),max(0,(${formatFfmpegNumber(effect.end)}-t)/${formatFfmpegNumber(ramp)})))`;
  const eased = createZoomEasingExpression(raw, effect);
  return `if(between(t,${formatFfmpegNumber(effect.start)},${formatFfmpegNumber(effect.end)}),${eased},0)`;
}

function createZoomEasingExpression(progress: string, effect: RelativeZoomEffect): string {
  switch (effect.easing ?? "ease-in-out") {
    case "linear":
      return progress;
    case "ease-in":
      return `(${progress})*(${progress})`;
    case "ease-out":
      return `1-(1-(${progress}))*(1-(${progress}))`;
    case "custom": {
      const [, y1, , y2] = effect.bezier ?? [0.42, 0, 0.58, 1];
      return `3*(1-(${progress}))*(1-(${progress}))*(${progress})*${formatFfmpegNumber(y1)}+3*(1-(${progress}))*(${progress})*(${progress})*${formatFfmpegNumber(y2)}+(${progress})*(${progress})*(${progress})`;
    }
    case "ease-in-out":
      return `(${progress})*(${progress})*(3-2*(${progress}))`;
  }
}

function appendSpeedVideoFilters(
  filters: string[],
  inputLabel: string,
  outputLabel: string,
  regions: RelativeSpeedRegion[],
  prefix = "vspeed"
): void {
  const sources = regions.map((_region, index) => `${prefix}${index}src`);
  filters.push(`[${inputLabel}]split=${regions.length}${sources.map((label) => `[${label}]`).join("")}`);
  const outputs = regions.map((region, index) => {
    const output = `${prefix}${index}`;
    filters.push(
      `[${sources[index]}]trim=start=${formatFfmpegNumber(region.start)}:end=${formatFfmpegNumber(region.end)},` +
      `setpts=(PTS-STARTPTS)/${formatFfmpegNumber(region.rate)}[${output}]`
    );
    return `[${output}]`;
  });
  filters.push(`${outputs.join("")}concat=n=${outputs.length}:v=1:a=0[${outputLabel}]`);
}

function appendSpeedAudioFilters(
  filters: string[],
  inputLabel: string,
  outputLabel: string,
  regions: RelativeSpeedRegion[]
): void {
  const sources = regions.map((_region, index) => `aspeed${index}src`);
  filters.push(`[${inputLabel}]asplit=${regions.length}${sources.map((label) => `[${label}]`).join("")}`);
  const outputs = regions.map((region, index) => {
    const output = `aspeed${index}`;
    filters.push(
      `[${sources[index]}]atrim=start=${formatFfmpegNumber(region.start)}:end=${formatFfmpegNumber(region.end)},` +
      `asetpts=PTS-STARTPTS,atempo=${formatFfmpegNumber(region.rate)}[${output}]`
    );
    return `[${output}]`;
  });
  filters.push(`${outputs.join("")}concat=n=${outputs.length}:v=0:a=1[${outputLabel}]`);
}

/**
 * Build the `drawtext` filter for a single overlay, without stream labels so
 * that it works in both a labelled `-filter_complex` chain (the timeline
 * composition) and a plain `-vf` chain (the single-source export).
 */
export function createTextOverlayDrawtext(
  overlay: TimelineCompositionTextOverlay,
  height: number,
  width: number
): string {
  const start = formatFfmpegNumber(overlay.start);
  const end = formatFfmpegNumber(overlay.end);
  const ramp = formatFfmpegNumber(overlay.ramp ?? Math.min(0.4, Math.max(0.08, (overlay.end - overlay.start) / 2)));
  const progress = `clip((t-${start})/${ramp},0,1)`;
  const baseFontSize = Math.max(12, Math.round(overlay.size * height / 1080));
  const motion = overlay.motion ?? {};
  const scale = motion.scale?.length ? `(${createKeyframeExpression(motion.scale)})` : null;
  const fontSize = overlay.animation === "pop"
    ? `'${baseFontSize}*(0.72+0.28*${progress})${scale ? `*${scale}` : ""}'`
    : scale ? `'max(1,${baseFontSize}*${scale})'` : String(baseFontSize);
  const centreX = motion.x?.length ? `(${createKeyframeExpression(motion.x)})/100` : formatFfmpegNumber(overlay.x / 100);
  const centreY = motion.y?.length ? `(${createKeyframeExpression(motion.y)})/100` : formatFfmpegNumber(overlay.y / 100);
  const x = `${centreX}*w-text_w/2`;
  const baseY = `${centreY}*h-text_h/2`;
  const y = overlay.animation === "slide-up"
    ? `${baseY}+(1-${progress})*${formatFfmpegNumber(height * 0.04)}`
    : baseY;
  const baseOpacity = formatFfmpegNumber(Math.max(0, Math.min(100, overlay.opacity ?? 100)) / 100);
  const opacity = motion.opacity?.length ? `${baseOpacity}*clip(${createKeyframeExpression(motion.opacity)},0,1)` : baseOpacity;
  const alpha = overlay.animation === "none"
    ? (motion.opacity?.length ? `'${opacity}'` : opacity)
    : `'${opacity}*${progress}'`;
  // Mirrors the preview's `text-shadow: 0 2px 10px rgb(0 0 0 / 0.9)`. drawtext
  // has no blur, so the offset is scaled with the frame and the colour carries
  // the softness. Without it, light text on light footage is unreadable in the
  // export while looking fine in the editor.
  const shadowOffset = Math.max(1, Math.round(height * 2 / 1080));
  const font = resolveOverlayFont(overlay);
  const layout = overlay.wrap === false
    ? { text: overlay.text, lineSpacing: 0 }
    : layOutOverlayText(overlay, font.filePath, baseFontSize, width);
  const shadow = overlay.shadow === false ? "" : `shadowx=0:shadowy=${shadowOffset}:shadowcolor=black@0.9:`;
  return (
    `drawtext=text='${escapeDrawtextText(layout.text)}':` +
    `${font.argument}:` +
    `fontcolor=0x${overlay.color.slice(1)}:fontsize=${fontSize}:x='${x}':y='${y}':` +
    `alpha=${alpha}:${shadow}` +
    `text_align=C:line_spacing=${layout.lineSpacing}:` +
    `enable='between(t,${start},${end})'`
  );
}

/**
 * The preview wraps overlay text and centres the lines; drawtext does neither,
 * so the line breaks are computed here against the same font the filter draws
 * with.
 *
 * Without bundled metrics -- a non-sans family, or a missing font file -- the
 * text is passed through unwrapped, which is how it behaved before.
 */
function layOutOverlayText(
  overlay: TimelineCompositionTextOverlay,
  fontFilePath: string | null,
  fontSize: number,
  width: number
): { text: string; lineSpacing: number } {
  const metrics = fontFilePath ? loadFontMetrics(fontFilePath) : null;
  if (!metrics || width <= 0) {
    return { text: overlay.text, lineSpacing: 0 };
  }

  // `leading-tight` in the preview is a 1.25 line height. drawtext stacks lines
  // at the font's own baseline distance, so line_spacing carries the remainder.
  const naturalLineHeight = metrics.lineHeight / metrics.unitsPerEm;
  return {
    text: wrapTextToWidth(overlay.text, resolveOverlayWrapWidth(overlay.x, width), fontSize, metrics),
    lineSpacing: Math.round((1.25 - naturalLineHeight) * fontSize)
  };
}

/**
 * Width the preview wraps within, reproduced rather than idealised.
 *
 * The overlay is an absolutely positioned element with `left: x%`, no width and
 * `max-w-[90%]`, so CSS shrink-to-fit gives it whatever room is left between
 * `left` and the right edge, capped at 90%. The `translate(-50%)` that centres
 * it on the anchor runs after layout and does not widen the box. Text placed at
 * x=75% therefore wraps within a quarter of the frame, and only text at x=0
 * ever gets the full 90%.
 *
 * Using a flat 90% here would wrap the export differently from the editor,
 * which is the mismatch this is meant to remove.
 */
function resolveOverlayWrapWidth(x: number, width: number): number {
  const availableRatio = Math.max(0, 1 - Math.max(0, Math.min(100, x)) / 100);
  return width * Math.min(0.9, availableRatio);
}

/** Most clicks drawn in one export; a long, click-heavy video keeps the first ones. */
export const maxExportClicks = 400;

/** A click's centre in frame pixels, through the letterboxing of its picture. */
export function placeClick(click: TimelineCompositionClick, frameWidth: number, frameHeight: number): { x: number; y: number } {
  const aspect = click.pictureAspect && click.pictureAspect > 0 ? click.pictureAspect : frameWidth / frameHeight;
  const pictureWidth = Math.min(frameWidth, frameHeight * aspect);
  const pictureHeight = pictureWidth / aspect;
  return {
    x: (frameWidth - pictureWidth) / 2 + click.x / 100 * pictureWidth,
    y: (frameHeight - pictureHeight) / 2 + click.y / 100 * pictureHeight
  };
}

/**
 * The click effect at every click: one short PNG sequence, split once per
 * click and shifted to its time. Runs on the timeline picture before zoom and
 * speed, so a zoomed click's ripple grows with the picture.
 */
async function appendClickFilters(
  filters: string[],
  args: string[],
  inputLabel: string,
  style: ClickStyle,
  clicks: TimelineCompositionClick[],
  width: number,
  height: number,
  fps: number,
  directory: string,
  nextInput: () => number
): Promise<string> {
  const items = [...clicks].sort((a, b) => a.time - b.time).slice(0, maxExportClicks);
  const frames = await writeClickFrames(style, height, fps, directory);
  args.push(...frames.input);
  const input = nextInput();
  const branches = items.map((_click, index) => `clk${index}`);
  filters.push(`[${input}:v]format=rgba,split=${items.length}${branches.map((label) => `[${label}]`).join("")}`);
  const length = frames.frames / fps;
  let current = inputLabel;
  for (const [index, click] of items.entries()) {
    const point = placeClick(click, width, height);
    const start = formatFfmpegNumber(click.time);
    const end = formatFfmpegNumber(click.time + length);
    const x = Math.round(point.x - frames.size / 2);
    const y = Math.round(point.y - frames.size / 2);
    filters.push(`[${branches[index]}]setpts=PTS-STARTPTS+${start}/TB[clks${index}]`);
    const next = `vclick${index}`;
    filters.push(`[${current}][clks${index}]overlay=x=${x}:y=${y}:eof_action=pass:enable='between(t,${start},${end})'[${next}]`);
    current = next;
  }
  return current;
}

/**
 * Arrows, boxes, highlights, steps, callouts and spotlights: each is a PNG (or
 * a short PNG sequence for its entrance) overlaid from its start time, with
 * step numbers and callout words drawn on top. Spotlights go first so they
 * dim the picture but not the other shapes.
 */
async function appendShapeFilters(
  filters: string[],
  args: string[],
  inputLabel: string,
  shapes: TimelineCompositionShape[],
  width: number,
  height: number,
  fps: number,
  directory: string,
  nextInput: () => number
): Promise<string> {
  const ordered = [...shapes].sort((a, b) =>
    Number(b.kind === "spotlight") - Number(a.kind === "spotlight") || a.start - b.start);
  let current = inputLabel;
  for (const [index, shape] of ordered.entries()) {
    const frames = await writeShapeFrames(shape, width, height, fps, directory, `shape${index}`);
    args.push(...frames.input);
    const input = nextInput();
    const start = formatFfmpegNumber(shape.start);
    const end = formatFfmpegNumber(shape.end);
    filters.push(`[${input}:v]format=rgba,setpts=PTS-STARTPTS+${start}/TB[shp${index}]`);
    const next = `vshape${index}`;
    filters.push(`[${current}][shp${index}]overlay=x=${frames.left}:y=${frames.top}:eof_action=repeat:enable='between(t,${start},${end})'[${next}]`);
    current = next;
    const text = getShapeText(shape, width, height);
    if (text) {
      filters.push(`[${current}]${createTextOverlayDrawtext(text, height, width)}[${next}t]`);
      current = `${next}t`;
    }
  }
  return current;
}

/** The step number or callout words as a text overlay centred on the shape. */
export function getShapeText(shape: TimelineCompositionShape, width: number, height: number): TimelineCompositionTextOverlay | null {
  const words = shape.kind === "step" ? String(shape.stepNumber ?? 1) : shape.kind === "callout" ? (shape.text ?? "").trim() : "";
  if (!words) return null;
  const pixelWidth = shape.width / 100 * width;
  const pixelHeight = shape.height / 100 * height;
  return {
    start: shape.start,
    end: shape.end,
    text: words,
    x: shape.x + shape.width / 2,
    y: shape.y + shape.height / 2,
    // Text overlay sizes are pixels at 1080p.
    size: getShapeTextSize(shape.kind, pixelWidth, pixelHeight) * 1080 / height,
    color: shape.kind === "step" ? "#ffffff" : getContrastTextColor(shape.color),
    weight: shape.kind === "step" ? 800 : 700,
    animation: shape.animation === "pop" ? "pop" : shape.animation === "draw" ? "fade" : "none",
    shadow: false,
    wrap: false,
    ramp: shapeEntranceSeconds
  };
}

function appendTextOverlayFilters(
  filters: string[],
  inputLabel: string,
  outputLabel: string,
  overlays: TimelineCompositionTextOverlay[],
  width: number,
  height: number
): void {
  let currentLabel = inputLabel;
  overlays.forEach((overlay, index) => {
    const nextLabel = index === overlays.length - 1 ? outputLabel : `vtext${index}`;
    filters.push(
      `[${currentLabel}]${createTextOverlayDrawtext(overlay, height, width)}[${nextLabel}]`
    );
    currentLabel = nextLabel;
  });
}

/**
 * Builds fixed-duration transition windows. Half of each window comes from the
 * outgoing clip and half from the incoming clip; cloned boundary frames fill
 * the opposite halves before FFmpeg's xfade combines them. Clip/timeline
 * duration therefore stays unchanged and subtitles remain synchronized.
 */
function appendTransitionVideoFilters(
  filters: string[],
  pieces: CompositionPiece[],
  transitions: TimelineCompositionTransition[],
  width: number,
  height: number,
  fps = 30,
  fit: "contain" | "cover" = "contain"
): void {
  const transitionAfter = new Map<number, TimelineCompositionTransition>();
  for (let index = 0; index < pieces.length - 1; index += 1) {
    const transition = getTransitionBetween(pieces[index], pieces[index + 1], transitions);
    if (transition) transitionAfter.set(index, transition);
  }

  const labels = pieces.map((piece, index) => {
    const incoming = transitionAfter.get(index - 1);
    const outgoing = transitionAfter.get(index);
    const lead = (incoming?.duration ?? 0) / 2;
    const trail = (outgoing?.duration ?? 0) / 2;
    const base = `v${index}base`;
    const branchNames = ["body", ...(incoming ? ["head"] : []), ...(outgoing ? ["tail"] : [])];
    filters.push(
      `[${piece.inputIndex}:v:0]setpts=PTS-STARTPTS,` +
      (fit === "cover"
        ? `scale=${width}:${height}:force_original_aspect_ratio=increase,${createColorFilters(piece.segment?.color)}crop=${width}:${height},`
        : `scale=${width}:${height}:force_original_aspect_ratio=decrease,${createColorFilters(piece.segment?.color)}pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,`) +
      `setsar=1,fps=${fps},format=yuv420p[${base}]`
    );
    const sources = branchNames.map((name) => `v${index}${name}src`);
    if (sources.length === 1) filters.push(`[${base}]null[${sources[0]}]`);
    else filters.push(`[${base}]split=${sources.length}${sources.map((label) => `[${label}]`).join("")}`);

    const body = `v${index}body`;
    filters.push(
      `[${sources[0]}]trim=start=${formatFfmpegNumber(lead)}:` +
      `end=${formatFfmpegNumber(piece.duration - trail)},setpts=PTS-STARTPTS[${body}]`
    );
    let sourceIndex = 1;
    let head: string | null = null;
    let tail: string | null = null;
    if (incoming) {
      head = `v${index}head`;
      filters.push(
        `[${sources[sourceIndex++]}]trim=start=0:end=${formatFfmpegNumber(lead)},setpts=PTS-STARTPTS,` +
        `tpad=start_mode=clone:start_duration=${formatFfmpegNumber(lead)},` +
        `trim=duration=${formatFfmpegNumber(incoming.duration)},setpts=PTS-STARTPTS[${head}]`
      );
    }
    if (outgoing) {
      tail = `v${index}tail`;
      filters.push(
        `[${sources[sourceIndex]}]trim=start=${formatFfmpegNumber(piece.duration - trail)}:` +
        `end=${formatFfmpegNumber(piece.duration)},setpts=PTS-STARTPTS,` +
        `tpad=stop_mode=clone:stop_duration=${formatFfmpegNumber(trail)},` +
        `trim=duration=${formatFfmpegNumber(outgoing.duration)},setpts=PTS-STARTPTS[${tail}]`
      );
    }
    return { body, head, tail };
  });

  const outputUnits: string[] = [];
  for (let index = 0; index < pieces.length; index += 1) {
    outputUnits.push(`[${labels[index].body}]`);
    const transition = transitionAfter.get(index);
    if (!transition) continue;
    const tail = labels[index].tail;
    const head = labels[index + 1].head;
    if (!tail || !head) continue;
    const output = `vtransition${index}`;
    filters.push(
      `[${tail}][${head}]xfade=transition=${toFfmpegTransition(transition.type)}:` +
      `duration=${formatFfmpegNumber(transition.duration)}:offset=0[${output}]`
    );
    outputUnits.push(`[${output}]`);
  }
  filters.push(`${outputUnits.join("")}concat=n=${outputUnits.length}:v=1:a=0[vcat]`);
}

function getTransitionBetween(
  from: CompositionPiece | undefined,
  to: CompositionPiece | undefined,
  transitions: TimelineCompositionTransition[]
): TimelineCompositionTransition | null {
  if (!from?.segment?.id || !to?.segment?.id || from.gap || to.gap) return null;
  return transitions.find((item) =>
    item.fromSegmentId === from.segment?.id && item.toSegmentId === to.segment?.id
  ) ?? null;
}

function toFfmpegTransition(type: TimelineCompositionTransition["type"]): string {
  return ({ crossfade: "fade", "fade-black": "fadeblack", "slide-left": "slideleft", "wipe-left": "wipeleft" })[type];
}

export async function mediaHasAudio(filePath: string): Promise<boolean> {
  try {
    const stderr = await runProcessCapture(resolveFfmpegPath(), ["-i", filePath]);
    return /Stream #\S+: Audio:/i.test(stderr);
  } catch (error) {
    return /Stream #\S+: Audio:/i.test(error instanceof Error ? error.message : String(error));
  }
}

/** Read the duration FFmpeg reports after a recording container is remuxed. */
export async function probeMediaDurationMs(filePath: string): Promise<number | null> {
  let output = "";
  try {
    output = await runProcessCapture(resolveFfmpegPath(), ["-i", filePath]);
  } catch (error) {
    output = error instanceof Error ? error.message : String(error);
  }
  return parseFfmpegDurationMs(output);
}

/** Frame size of the first video stream, used to size and wrap text overlays. */
export async function probeMediaSize(
  filePath: string
): Promise<{ width: number; height: number } | null> {
  let output = "";
  try {
    output = await runProcessCapture(resolveFfmpegPath(), ["-i", filePath]);
  } catch (error) {
    output = error instanceof Error ? error.message : String(error);
  }
  return parseFfmpegSize(output);
}

export function parseFfmpegSize(
  output: string
): { width: number; height: number } | null {
  const match = /Stream #\S+: Video:.*?,\s*(\d+)x(\d+)/iu.exec(output);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? { width, height } : null;
}

export function parseFfmpegDurationMs(output: string): number | null {
  const match = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/iu.exec(output);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const durationMs = ((hours * 60 + minutes) * 60 + seconds) * 1000;
  return Number.isFinite(durationMs) && durationMs >= 0 ? Math.round(durationMs) : null;
}

function addInput(args: string[], inputPath: string, trimStart: number): void {
  if (trimStart > 0) {
    args.push("-ss", formatFfmpegNumber(trimStart));
  }

  args.push("-i", inputPath);
}

export function createVideoFilter(
  resolution: ExportResolution,
  subtitlePath?: string | null,
  textOverlays?: TimelineCompositionTextOverlay[] | null,
  sourceSize?: { width: number; height: number } | null,
  options: { format?: ExportVideoFormat; shape?: ExportShape; frameRate?: ExportFrameRate } = {}
): string {
  const frame = getOutputDimensions(resolution, options.format ?? "mp4", options.shape);
  // The picture is fitted to a 16:9 area as wide as the frame; a taller frame
  // then holds it over a blurred fill (see createFinishingFilters).
  const dimensions = frame ? getContentDimensions(frame) : null;
  const filters: string[] = [];

  if (dimensions) {
    const [width, height] = dimensions;
    filters.push(
      `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`
    );
  }

  filters.push("setsar=1");
  // Overlays are sized and wrapped against the frame they are drawn on. With an
  // explicit export resolution that is the padded output; at "source"
  // resolution it is the probed input, falling back to 1080p so text stays
  // legible and wraps sanely when the probe fails.
  const overlayWidth = dimensions?.[0] ?? sourceSize?.width ?? 1920;
  const overlayHeight = dimensions?.[1] ?? sourceSize?.height ?? 1080;
  for (const overlay of textOverlays ?? []) {
    filters.push(createTextOverlayDrawtext(overlay, overlayHeight, overlayWidth));
  }
  // Subtitles come after overlay text so burned-in captions stay above it,
  // matching the layering the timeline composition produces.
  filters.push(...createFinishingFilters({
    content: dimensions,
    frame,
    subtitlePath,
    fps: options.format === "gif" || options.frameRate
      ? getOutputFrameRate(options.format ?? "mp4", options.frameRate)
      : null,
    gif: options.format === "gif"
  }));
  return filters.join(",");
}

/** Frames per second an export renders at. A GIF is always 15. */
/** A 12 ms fade, or a quarter of a very short clip, at each audio clip edge. */
export function getDeclickFadeSeconds(duration: number): number {
  return duration > 0 ? Math.min(0.012, duration / 4) : 0;
}

export function getOutputFrameRate(format: ExportVideoFormat, frameRate?: ExportFrameRate): number {
  return format === "gif" ? 15 : frameRate ?? 30;
}

/**
 * The finished frame size, or null to keep the source size. A GIF is 480 px
 * on its long side whatever the resolution. 9:16 and 1:1 swap or square the
 * 16:9 size, so "1080p" gives 1080×1920 and 1080×1080.
 */
export function getOutputDimensions(
  resolution: ExportResolution,
  format: ExportVideoFormat,
  shape: ExportShape = "wide"
): [number, number] | null {
  if (format === "gif") {
    return shape === "tall" ? [270, 480] : shape === "square" ? [480, 480] : shape === "portrait" ? [384, 480] : [480, 270];
  }
  const base = getResolutionDimensions(resolution) ?? (shape === "wide" ? null : [1920, 1080] as [number, number]);
  if (!base) return null;
  const [width, height] = base;
  return shape === "tall"
    ? [height, width]
    : shape === "square"
      ? [height, height]
      : shape === "portrait" ? [height, evenDimension(height * 5 / 4)] : [width, height];
}

/** The 16:9 picture an edit is composed at for a given frame: the frame itself when it is 16:9. */
export function getContentDimensions(frame: [number, number]): [number, number] {
  const [width, height] = frame;
  if (width * 9 === height * 16) return [width, height];
  return [width, evenDimension(width * 9 / 16)];
}

/** The 16:9 picture a cropping shape takes its window from: as tall as the frame, at most 1080. */
export function getCropContentDimensions(frame: [number, number]): [number, number] {
  const height = evenDimension(Math.min(frame[1], 1080));
  return [evenDimension(height * 16 / 9), height];
}

/**
 * The crop for a cropping shape: a window of the picture whose left edge
 * holds at each point and glides to the next over `smoothing` seconds,
 * eased like the preview (canvas.ts interpolateFraming).
 */
export function createFramingCrop(
  framing: { window: number; points: Array<{ time: number; value: number }>; smoothing: number },
  contentWidth: number,
  contentHeight: number
): { width: number; height: number; x: string } {
  const width = Math.min(contentWidth, evenDimension(contentWidth * framing.window));
  const room = contentWidth - width;
  const points = framing.points.length > 0 ? [...framing.points].sort((a, b) => a.time - b.time) : [{ time: 0, value: 0.5 }];
  const px = (value: number) => formatFfmpegNumber(Math.min(room, Math.max(0, Math.round(value * contentWidth))));
  let expression = px(points[points.length - 1].value);
  for (let index = points.length - 1; index >= 1; index -= 1) {
    const previous = points[index - 1];
    const point = points[index];
    const start = Math.max(previous.time, point.time - framing.smoothing);
    const span = Math.max(0.001, point.time - start);
    const progress = `min(1,max(0,(t-${formatFfmpegNumber(start)})/${formatFfmpegNumber(span)}))`;
    const glide = `${px(previous.value)}+(${px(point.value)}-${px(previous.value)})*${progress}*${progress}*(3-2*${progress})`;
    expression = `if(lt(t,${formatFfmpegNumber(start)}),${px(previous.value)},if(lt(t,${formatFfmpegNumber(point.time)}),${glide},${expression}))`;
  }
  if (points.length > 1 || points[0].time > 0) {
    // Before the first point the crop waits there.
    expression = `if(lt(t,${formatFfmpegNumber(points[0].time)}),${px(points[0].value)},${expression})`;
  }
  return { width, height: contentHeight, x: expression };
}

/**
 * Chain items that finish a composed picture: place it in a differently
 * shaped frame over a blurred, darkened fill of itself, burn subtitles in at
 * the frame's size, fix the frame rate, and build a GIF palette. Items may
 * hold `;` branches; the chain still has one input and one output.
 */
export function createFinishingFilters(input: {
  content: [number, number] | null;
  frame: [number, number] | null;
  /** Fill the frame with this window of the picture instead of fitting it over a blurred fill. */
  framing?: { width: number; height: number; x: string } | null;
  subtitlePath?: string | null;
  fps?: number | null;
  gif?: boolean;
  /** A prepared image stream to pin in a corner of the final frame. */
  watermark?: { label: string; corner: TimelineCompositionWatermark["corner"]; margin: number } | null;
  /** The camera band or bubble of a tall, square or portrait frame, on while `enable` holds. */
  frameCamera?: { label: string; x: number; y: number; enable: string } | null;
  lowerThird?: TimelineCompositionLowerThird | null;
}): string[] {
  const items: string[] = [];
  const { content, frame } = input;
  if (content && frame && input.framing) {
    const { width, height, x } = input.framing;
    items.push(`crop=${width}:${height}:x='${x}':y=0`, `scale=${frame[0]}:${frame[1]}`, "setsar=1");
  } else if (content && frame && (content[0] !== frame[0] || content[1] !== frame[1])) {
    const [width, height] = frame;
    const radius = Math.max(4, Math.round(Math.min(width, height) / 24));
    const chroma = Math.max(2, Math.floor(radius / 2));
    items.push(
      "split=2[rfbgsrc][rffg];" +
      `[rfbgsrc]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},` +
      `boxblur=${radius}:2:${chroma}:2,eq=brightness=-0.08[rfbg];` +
      "[rfbg][rffg]overlay=(W-w)/2:(H-h)/2",
      "setsar=1"
    );
  }
  if (input.frameCamera) {
    const { label, x, y, enable } = input.frameCamera;
    items.push(`null[fcbase];[fcbase][${label}]overlay=${x}:${y}:enable='${enable}':eof_action=pass:format=auto`);
  }
  if (input.watermark) {
    const { label, corner, margin } = input.watermark;
    const x = corner.endsWith("left") ? String(margin) : `main_w-overlay_w-${margin}`;
    const y = corner.startsWith("top") ? String(margin) : `main_h-overlay_h-${margin}`;
    items.push(`null[wmbase];[wmbase][${label}]overlay=${x}:${y}:format=auto`);
  }
  if (input.lowerThird && frame) items.push(...createLowerThirdFilters(input.lowerThird, frame[0], frame[1]));
  if (input.subtitlePath) items.push(`subtitles='${escapeFilterPath(input.subtitlePath)}'`);
  if (input.fps) items.push(`fps=${input.fps}`);
  if (input.gif) {
    items.push(
      "split[gifa][gifb];[gifa]palettegen=stats_mode=diff[gifpal];" +
      "[gifb][gifpal]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle"
    );
  }
  return items;
}

/** Scales the watermark image to its share of the frame width and applies its opacity. */
export function createWatermarkSourceFilter(
  inputIndex: number,
  watermark: Pick<TimelineCompositionWatermark, "opacity" | "size">,
  frameWidth: number,
  label: string
): string {
  const width = evenDimension(frameWidth * Math.max(4, Math.min(40, watermark.size)) / 100);
  const alpha = formatFfmpegNumber(Math.max(0.1, Math.min(1, watermark.opacity / 100)));
  return `[${inputIndex}:v]scale=${width}:-2,format=rgba,colorchannelmixer=aa=${alpha}[${label}]`;
}

/**
 * The lower third as the preview draws it: a brand-colour bar, then a dark
 * box with the name above the role, 3% in from the left and 8% up from the
 * bottom. Sizes follow the frame height.
 */
export function createLowerThirdFilters(
  lowerThird: TimelineCompositionLowerThird,
  width: number,
  height: number
): string[] {
  const nameSize = Math.max(12, Math.round(height * 0.044));
  const roleSize = Math.max(10, Math.round(height * 0.031));
  const padX = Math.round(height * 0.022);
  const padY = Math.round(height * 0.014);
  const bar = Math.max(3, Math.round(height * 0.0075));
  const gap = Math.round(height * 0.006);
  const hasRole = lowerThird.role.trim().length > 0;
  const nameFont = resolveOverlayFont({ weight: 800, fontFamily: lowerThird.fontFamily });
  const roleFont = resolveOverlayFont({ weight: 400, fontFamily: lowerThird.fontFamily });
  const measure = (text: string, size: number, filePath: string | null) => {
    const metrics = filePath ? loadFontMetrics(filePath) : null;
    return metrics ? measureTextWidth(text, size, metrics) : text.length * size * 0.58;
  };
  const textWidth = Math.max(
    measure(lowerThird.name, nameSize, nameFont.filePath),
    hasRole ? measure(lowerThird.role, roleSize, roleFont.filePath) : 0
  );
  const boxWidth = Math.ceil(textWidth) + padX * 2;
  const nameLine = Math.round(nameSize * 1.2);
  const roleLine = Math.round(roleSize * 1.2);
  const boxHeight = padY * 2 + nameLine + (hasRole ? gap + roleLine : 0);
  const left = Math.round(width * 0.03);
  const top = height - Math.round(height * 0.08) - boxHeight;
  const enable = `enable='between(t,${formatFfmpegNumber(lowerThird.start)},${formatFfmpegNumber(lowerThird.end)})'`;
  const filters = [
    `drawbox=x=${left}:y=${top}:w=${bar}:h=${boxHeight}:color=0x${lowerThird.color.slice(1)}@1:t=fill:${enable}`,
    `drawbox=x=${left + bar}:y=${top}:w=${boxWidth}:h=${boxHeight}:color=0x0a0a0c@0.88:t=fill:${enable}`,
    `drawtext=text='${escapeDrawtextText(lowerThird.name)}':${nameFont.argument}:fontcolor=0xffffff:` +
      `fontsize=${nameSize}:x=${left + bar + padX}:y=${top + padY + Math.round((nameLine - nameSize) / 2)}:${enable}`
  ];
  if (hasRole) {
    filters.push(
      `drawtext=text='${escapeDrawtextText(lowerThird.role)}':${roleFont.argument}:fontcolor=0xd4d4d4:` +
      `fontsize=${roleSize}:x=${left + bar + padX}:y=${top + padY + nameLine + gap + Math.round((roleLine - roleSize) / 2)}:${enable}`
    );
  }
  return filters;
}

/**
 * Hides each area: a copy of the box is cut out, blurred, pixelated or filled,
 * and laid back over the picture while the area is active. A followed area's
 * box moves along its keyframes.
 */
export function appendRedactionFilters(
  filters: string[],
  inputLabel: string,
  outputLabel: string,
  redactions: TimelineCompositionRedaction[],
  frameHeight: number
): void {
  let current = inputLabel;
  redactions.forEach((redaction, index) => {
    const width = Math.max(2, Math.round(redaction.width / 2) * 2);
    const height = Math.max(2, Math.round(redaction.height / 2) * 2);
    const x = createTrackExpression(redaction.track, "x", redaction.x, redaction.start);
    const y = createTrackExpression(redaction.track, "y", redaction.y, redaction.start);
    const base = `hide${index}base`;
    const copy = `hide${index}copy`;
    const effect = `hide${index}fx`;
    const next = index === redactions.length - 1 ? outputLabel : `hide${index}out`;
    const strength = Math.max(1, Math.min(100, redaction.strength));
    let treatment: string;
    if (redaction.style === "solid") {
      treatment = "drawbox=x=0:y=0:w=iw:h=ih:color=black@1:t=fill";
    } else if (redaction.style === "pixelate") {
      const block = Math.max(2, Math.round((4 + strength * 0.36) * frameHeight / 1080));
      treatment = `scale=${Math.max(1, Math.floor(width / block))}:${Math.max(1, Math.floor(height / block))}:flags=area,` +
        `scale=${width}:${height}:flags=neighbor`;
    } else {
      treatment = `gblur=sigma=${formatFfmpegNumber((2 + strength * 0.38) * frameHeight / 1080)}:steps=2`;
    }
    filters.push(`[${current}]split=2[${base}][${copy}]`);
    filters.push(`[${copy}]crop=${width}:${height}:'${x}':'${y}',${treatment}[${effect}]`);
    filters.push(
      `[${base}][${effect}]overlay=x='${x}':y='${y}':` +
      `enable='between(t,${formatFfmpegNumber(redaction.start)},${formatFfmpegNumber(redaction.end)})'[${next}]`
    );
    current = next;
  });
}

/**
 * A piecewise-linear expression of `t` through the keyframes, holding the
 * first value before them and the last after.
 */
export function createTrackExpression(
  track: TimelineCompositionRedaction["track"],
  axis: "x" | "y",
  fallback: number,
  start: number
): string {
  const keys = (track ?? []).filter((key) => Number.isFinite(key.time)).slice(0, 160);
  if (keys.length < 2) return String(Math.round(keys[0]?.[axis] ?? fallback));
  let expression = String(Math.round(keys[keys.length - 1][axis]));
  for (let index = keys.length - 2; index >= 0; index -= 1) {
    const from = keys[index];
    const to = keys[index + 1];
    const span = Math.max(1e-3, to.time - from.time);
    const slope = (to[axis] - from[axis]) / span;
    const segment = slope === 0
      ? String(Math.round(from[axis]))
      : `${formatFfmpegNumber(from[axis])}+${formatFfmpegNumber(slope)}*(t-${formatFfmpegNumber(from.time)})`;
    expression = `if(lt(t,${formatFfmpegNumber(to.time)}),${segment},${expression})`;
  }
  return keys[0].time > start ? `if(lt(t,${formatFfmpegNumber(keys[0].time)}),${Math.round(keys[0][axis])},${expression})` : expression;
}

/** Space between the watermark and the frame edge: 3% of the width. */
export function getWatermarkMargin(frameWidth: number): number {
  return Math.max(4, Math.round(frameWidth * 0.03));
}

function evenDimension(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

/** Write a PNG still of `videoPath` at `atSeconds`. */
export async function writeExportThumbnail(
  videoPath: string,
  pngPath: string,
  atSeconds: number
): Promise<void> {
  await runProcess(resolveFfmpegPath(), [
    "-y",
    "-ss",
    formatFfmpegNumber(Math.max(0, atSeconds)),
    "-i",
    videoPath,
    "-frames:v",
    "1",
    "-update",
    "1",
    pngPath
  ]);
}

function getResolutionDimensions(resolution: ExportResolution): [number, number] | null {
  switch (resolution) {
    case "720p":
      return [1280, 720];
    case "1080p":
      return [1920, 1080];
    case "1440p":
      return [2560, 1440];
    case "2160p":
      return [3840, 2160];
    case "source":
      return null;
  }
}

/** x264 / VP9 constant-quality values per quality choice; "balanced" keeps the long-standing defaults. */
const h264Crf: Record<ExportQuality, string> = { small: "26", balanced: "20", best: "17" };
const vp9Crf: Record<ExportQuality, string> = { small: "38", balanced: "30", best: "24" };
/** Hardware H.264 bitrate in Mbit/s for a 1080p30 frame; scaled by pixel count and frame rate. */
const hardwareMbpsAt1080p: Record<ExportQuality, number> = { small: 4, balanced: 8, best: 14 };

export async function createCodecArgs(
  format: ExportVideoFormat,
  quality: ExportQuality = "balanced",
  frame: [number, number] | null = null,
  fps = 30
): Promise<string[]> {
  if (format === "mp3") {
    return ["-vn", "-c:a", "libmp3lame", "-b:a", "192k"];
  }

  if (format === "gif") {
    // Loop forever, as GIFs in chat apps are expected to.
    return ["-an", "-loop", "0"];
  }

  if (format === "webm") {
    return [
      "-c:v",
      "libvpx-vp9",
      "-b:v",
      "0",
      "-crf",
      vp9Crf[quality],
      "-c:a",
      "libopus",
      "-b:a",
      "128k"
    ];
  }

  const hardwareEncoder = await getWorkingH264Encoder();
  const [width, height] = frame ?? [1920, 1080];
  const megabits = Math.max(
    2,
    Math.round(hardwareMbpsAt1080p[quality] * (width * height) / (1920 * 1080) * (fps > 30 ? 1.5 : 1))
  );
  const videoArgs = hardwareEncoder
    ? ["-c:v", hardwareEncoder, "-b:v", `${megabits}M`]
    : ["-c:v", "libx264", "-preset", "medium", "-crf", h264Crf[quality]];
  return [
    ...videoArgs,
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart"
  ];
}

export function canStreamCopy(job: ExportVideoJob): boolean {
  const sourceExtension = path.extname(job.videoPath).toLowerCase();
  return (
    (job.format === "mp4" || job.format === "mov") &&
    (sourceExtension === ".mp4" || sourceExtension === ".mov") &&
    job.resolution === "source" &&
    (job.shape ?? "wide") === "wide" &&
    job.frameRate === undefined &&
    job.trimStart === 0 &&
    job.trimEnd === null &&
    job.audioTracks.length === 0 &&
    job.preserveSourceAudio &&
    job.sourceAudioVolume === 1 &&
    !job.subtitlePath &&
    // Overlays are drawn by a filter, which a stream copy would skip entirely.
    !job.textOverlays?.length
  );
}

let workingH264Encoder: Promise<string | null> | null = null;

async function getWorkingH264Encoder(): Promise<string | null> {
  workingH264Encoder ??= probeWorkingH264Encoder();
  return workingH264Encoder;
}

async function probeWorkingH264Encoder(): Promise<string | null> {
  const candidates = process.platform === "darwin"
    ? ["h264_videotoolbox"]
    : process.platform === "win32"
      ? ["h264_nvenc", "h264_qsv", "h264_amf"]
      : [];
  for (const encoder of candidates) {
    try {
      await runProcess(resolveFfmpegPath(), [
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x64:d=0.05",
        "-frames:v",
        "1",
        "-c:v",
        encoder,
        "-f",
        "null",
        "-"
      ]);
      return encoder;
    } catch {
      // Try the next hardware backend, then fall back to libx264.
    }
  }
  return null;
}

function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) {
    return 1;
  }

  // Allow up to a ~+12 dB boost to match the editor's master gain range.
  return Math.min(4, Math.max(0, volume));
}

function formatFfmpegNumber(value: number): string {
  return value.toFixed(3).replace(/\.?0+$/, "");
}

function escapeFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

function escapeDrawtextText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/:/g, "\\:")
    .replace(/%/g, "\\%")
    // A real newline is what drawtext breaks a line on. The filter-argument
    // parser treats a backslash as escaping the next character, so the "\n"
    // this used to emit arrived at drawtext as a bare "n" and printed as one.
    .replace(/\r\n/g, "\n");
}

// In-flight FFmpeg children, so the app can kill them on quit instead of
// letting an export/remux outlive the app (burning CPU, writing a half file).
const activeProcesses = new Set<ReturnType<typeof spawn>>();

// FFmpeg streams continuous progress/stats lines to stderr; keep only the tail
// so a long or corrupt job cannot grow an unbounded string in memory.
const maxStderrChars = 16_384;

type RunProcessOptions = ExportProcessControl & { durationSeconds?: number };

function runProcess(
  command: string,
  args: string[],
  options: RunProcessOptions = {}
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new Error("Export cancelled."));
      return;
    }
    const progressArgs = options.onProgress && options.durationSeconds
      ? ["-progress", "pipe:1", "-nostats"]
      : [];
    // -hide_banner + -loglevel error keep stderr to genuine failures instead of
    // the per-frame stats spam that otherwise floods the captured buffer.
    const child = spawn(command, ["-hide_banner", "-loglevel", "error", ...progressArgs, ...args], {
      windowsHide: true
    });
    activeProcesses.add(child);

    let stderr = "";
    let stdoutRemainder = "";
    let settled = false;
    let terminationError: Error | null = null;
    let lastPercent = 0;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      activeProcesses.delete(child);
      options.signal?.removeEventListener("abort", abort);
      if (timeout) clearTimeout(timeout);
      if (error) reject(error); else resolve();
    };
    const abort = () => {
      terminationError = new Error("Export cancelled.");
      child.kill("SIGKILL");
    };
    const timeoutMs = options.durationSeconds
      ? calculateExportTimeoutMs(options.durationSeconds)
      : null;
    const timeout = timeoutMs
      ? setTimeout(() => {
          terminationError = new Error("Export timed out before FFmpeg completed.");
          child.kill("SIGKILL");
        }, timeoutMs)
      : null;

    options.signal?.addEventListener("abort", abort, { once: true });

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutRemainder += chunk.toString();
      const lines = stdoutRemainder.split(/\r?\n/u);
      stdoutRemainder = lines.pop() ?? "";
      for (const line of lines) {
        const separator = line.indexOf("=");
        if (separator < 1 || !options.durationSeconds) continue;
        const key = line.slice(0, separator);
        const value = line.slice(separator + 1);
        if (key === "progress" && value === "end") {
          lastPercent = 100;
          options.onProgress?.(100, "Finalizing export…");
          continue;
        }
        const elapsed = parseFfmpegProgressSeconds(key, value);
        if (elapsed === null) continue;
        const percent = calculateExportPercent(elapsed, options.durationSeconds);
        if (percent >= lastPercent + 0.25) {
          lastPercent = percent;
          options.onProgress?.(percent, "Exporting video…");
        }
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-maxStderrChars);
    });

    child.on("error", (error: Error & { code?: string }) => {
      const reason = error.code ? `${error.code}: ${error.message}` : error.message;
      finish(new Error(`Failed to start FFmpeg at "${command}". ${reason}`));
    });
    child.on("close", (code) => {
      // Wait for close before callers remove the partial output, especially
      // on Windows where the child may still hold the output file open.
      if (terminationError) { finish(terminationError); return; }
      if (code === 0) {
        if (lastPercent < 100) options.onProgress?.(100, "Finalizing export…");
        finish();
        return;
      }

      finish(new Error(`FFmpeg exited with code ${code ?? "unknown"}: ${stderr}`));
    });
  });
}

function runProcessCapture(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, ["-hide_banner", "-nostdin", ...args], { windowsHide: true });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-maxStderrChars); });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve(stderr) : reject(new Error(stderr)));
  });
}

// Called on app quit: SIGKILL any in-flight FFmpeg child so it cannot outlive
// the app and keep encoding into a partial output file.
export function killActiveFfmpegProcesses(): void {
  for (const child of activeProcesses) {
    child.kill("SIGKILL");
  }
  activeProcesses.clear();
}

/** Noise removal and per-clip levelling, appended to one clip's audio chain. */
export function createAudioCleanupFilters(treatment: TimelineCompositionAudioTreatment | undefined): string {
  let chain = "";
  if (treatment?.denoise) {
    chain += `,afftdn=nr=${formatFfmpegNumber(treatment.denoise.reduction)}:nf=${formatFfmpegNumber(treatment.denoise.floor)}`;
  }
  if (treatment?.level != null) chain += `,loudnorm=I=${formatFfmpegNumber(treatment.level)}:TP=-2:LRA=7,aresample=48000`;
  return chain;
}

/**
 * A volume envelope, in timeline time, that lowers music by `amountDb` over
 * the speech ranges, easing down just before each and back up after it.
 * Only ranges near the clip's span go into the expression.
 */
export function createDuckFilter(
  ranges: ReadonlyArray<{ start: number; end: number }>,
  amountDb: number,
  clipStart: number,
  clipEnd: number
): string {
  const terms = ranges
    .filter((range) => range.end + duckReleaseSeconds > clipStart && range.start - duckAttackSeconds < clipEnd)
    .map((range) => {
      const rise = formatFfmpegNumber(range.start - duckAttackSeconds);
      const fall = formatFfmpegNumber(range.end + duckReleaseSeconds);
      return `clip(min((t-${rise})/${formatFfmpegNumber(duckAttackSeconds)},(${fall}-t)/${formatFfmpegNumber(duckReleaseSeconds)}),0,1)`;
    });
  if (terms.length === 0) return "";
  const drop = formatFfmpegNumber(1 - 10 ** (-amountDb / 20));
  return `,volume='1-${drop}*min(1,${terms.join("+")})':eval=frame`;
}

/**
 * A clip's colour, on its scaled picture before the letterbox padding, in the
 * preview shader's order: contrast and brightness per channel (lutrgb),
 * saturation and temperature (colorchannelmixer), the LUT, then the vignette.
 * Ends with a comma, or is empty when there's nothing to do.
 */
export function createColorFilters(color: TimelineCompositionColor | undefined): string {
  if (!color) return "";
  const { gain, offset, matrix, vignetteAngle } = color.stages;
  const channel = `clip(val*${formatFfmpegNumber(gain)}+${formatFfmpegNumber(offset * 255)},0,255)`;
  const names = ["r", "g", "b"];
  const mixer = matrix.map((value, index) => `${names[Math.floor(index / 3)]}${names[index % 3]}=${formatFfmpegNumber(value)}`).join(":");
  const filters = [
    "format=rgb24",
    `lutrgb=r='${channel}':g='${channel}':b='${channel}'`,
    `colorchannelmixer=${mixer}`
  ];
  if (color.lutPath) filters.push(`lut3d=file='${escapeFilterPath(color.lutPath)}':interp=trilinear`);
  if (vignetteAngle > 0) filters.push(`vignette=angle=${formatFfmpegNumber(vignetteAngle)}:eval=init:dither=0`);
  return `${filters.join(",")},`;
}
