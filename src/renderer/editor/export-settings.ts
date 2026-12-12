/**
 * Export dialog settings: presets, the size and time estimate, file naming and
 * the range summary. Pure functions, so the dialog and its tests share them.
 */
import type {
  ExportFrameRate,
  ExportQuality,
  ExportResolution,
  ExportShape,
  ExportSubtitleMode,
  ExportVideoFormat
} from "../../shared/types";
import { canvasShapeFileSuffix, canvasShapeLabels, getExtraShapeFileSuffix } from "../../shared/editor-domain/canvas";

export type ExportRange = "all" | "selection";

export interface ExportSettings {
  format: ExportVideoFormat;
  resolution: Exclude<ExportResolution, "source">;
  frameRate: ExportFrameRate;
  quality: ExportQuality;
  shape: ExportShape;
  /** More shapes to export in the same go, one file each. */
  alsoShapes: ExportShape[];
  subtitleMode: ExportSubtitleMode;
  range: ExportRange;
  thumbnail: boolean;
  /** Write the project's chapters into MP4, MOV and WebM files. */
  chapters: boolean;
  /** Save the YouTube chapter list next to the export. */
  chaptersText: boolean;
}

export type ExportPresetId = "youtube" | "reels" | "slack" | "email" | "custom";
type PresetValues = Pick<ExportSettings, "format" | "resolution" | "frameRate" | "quality" | "shape">;

export const exportPresets: Record<Exclude<ExportPresetId, "custom">, PresetValues> = {
  youtube: { format: "mp4", resolution: "1080p", frameRate: 60, quality: "best", shape: "wide" },
  reels: { format: "mp4", resolution: "1080p", frameRate: 30, quality: "balanced", shape: "tall" },
  slack: { format: "mp4", resolution: "1080p", frameRate: 30, quality: "balanced", shape: "wide" },
  email: { format: "mp4", resolution: "720p", frameRate: 30, quality: "small", shape: "wide" }
};

export const exportPresetOrder: ExportPresetId[] = ["youtube", "reels", "slack", "email", "custom"];

export const exportPresetLabels: Record<ExportPresetId, { name: string; detail: string }> = {
  youtube: { name: "YouTube", detail: "1080p · 60 fps" },
  reels: { name: "Reels", detail: "9:16 · 1080p" },
  slack: { name: "Slack", detail: "1080p · 30 fps" },
  email: { name: "Email", detail: "720p · small" },
  custom: { name: "Custom", detail: "Your settings" }
};

export const defaultExportSettings: ExportSettings = {
  ...exportPresets.youtube,
  alsoShapes: [],
  subtitleMode: "burn-in",
  range: "all",
  thumbnail: true,
  chapters: true,
  chaptersText: false
};

/** The preset every one of whose values the settings match, else "custom". */
export function matchExportPreset(settings: ExportSettings): ExportPresetId {
  for (const id of exportPresetOrder) {
    if (id === "custom") continue;
    const preset = exportPresets[id];
    if ((Object.keys(preset) as Array<keyof PresetValues>).every((key) => settings[key] === preset[key])) {
      return id;
    }
  }
  return "custom";
}

const baseMbps: Record<ExportSettings["resolution"], number> = { "720p": 2.5, "1080p": 5, "1440p": 9, "2160p": 18 };
const qualityFactor: Record<ExportQuality, number> = { small: 0.55, balanced: 1, best: 1.8 };
/** Rough encode speed, as multiples of real time, on an ordinary laptop. */
const encodeSpeed: Record<ExportSettings["resolution"], number> = { "720p": 4, "1080p": 2.2, "1440p": 1.2, "2160p": 0.5 };

/** A ballpark file size in bytes and encode time in seconds. */
export function estimateExport(settings: ExportSettings, durationSeconds: number): { bytes: number; seconds: number } {
  const duration = Math.max(0, durationSeconds);
  const fpsFactor = settings.frameRate === 60 ? 1.5 : 1;
  let mbps = baseMbps[settings.resolution] * qualityFactor[settings.quality] * fpsFactor;
  if (settings.format === "webm") mbps *= 0.8;
  if (settings.format === "mov") mbps *= 1.3;
  if (settings.format === "gif") mbps = 14;
  if (settings.format === "mp3") mbps = 0.192;
  const speed = settings.format === "mp3"
    ? 40
    : settings.format === "gif"
      ? encodeSpeed["720p"]
      : encodeSpeed[settings.resolution] / fpsFactor;
  return {
    bytes: (mbps * 1_000_000 / 8) * duration,
    seconds: Math.max(3, Math.round(duration / speed))
  };
}

export function formatEstimateSize(bytes: number): string {
  const megabytes = bytes / 1_000_000;
  if (megabytes >= 1000) return `${(megabytes / 1000).toFixed(1)} GB`;
  if (megabytes < 1) return "under 1 MB";
  return `${Math.round(megabytes)} MB`;
}

/** "45 s", or "2 min 05 s". */
export function formatSpokenDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  if (whole < 60) return `${whole} s`;
  return `${Math.floor(whole / 60)} min ${String(whole % 60).padStart(2, "0")} s`;
}

/** "02:48". */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
}

export function describeEstimate(settings: ExportSettings, durationSeconds: number): string {
  const { bytes, seconds } = estimateExport(settings, durationSeconds);
  return `${formatEstimateSize(bytes)} · about ${formatSpokenDuration(seconds)} on this computer`;
}

export function describeRange(range: { start: number; end: number }, fromSelection: boolean): string {
  const span = `${formatClock(range.start)} – ${formatClock(range.end)} · ${formatSpokenDuration(range.end - range.start)}`;
  return fromSelection ? `${span}, from your timeline selection` : span;
}

/** What the exporting card says about the file: "1080p · 9:16 · 60 fps · MP4". */
export function describeOutput(settings: ExportSettings): string {
  if (settings.format === "mp3") return "Audio only · MP3 · 192 kbps";
  const size = settings.format === "gif" ? "480 px" : settings.resolution === "2160p" ? "4K" : settings.resolution;
  const shape = settings.shape === "wide" ? "" : ` · ${canvasShapeLabels[settings.shape]}`;
  return `${size}${shape} · ${outputFrameRate(settings)} fps · ${settings.format.toUpperCase()}`;
}

export function outputFrameRate(settings: Pick<ExportSettings, "format" | "frameRate">): number {
  return settings.format === "gif" ? 15 : settings.frameRate;
}

/**
 * The file name stem for a default target: the project's name plus what sets
 * this export apart, as in "demo-vertical-clip". A name the user picked in a
 * save dialog is kept as it is.
 */
export function exportFileStem(baseStem: string, settings: ExportSettings, picked: boolean): string {
  if (picked) return baseStem;
  const shape = settings.format === "mp3" ? "" : canvasShapeFileSuffix[settings.shape];
  return `${baseStem}${shape}${settings.range === "selection" ? "-clip" : ""}`;
}

export const exportShapeOrder: ExportShape[] = ["wide", "tall", "square", "portrait"];

/** Every shape this export writes, main one first. MP3 has no picture, so only one. */
export function getExportShapes(settings: Pick<ExportSettings, "format" | "shape" | "alsoShapes">): ExportShape[] {
  if (settings.format === "mp3") return [settings.shape];
  return [settings.shape, ...exportShapeOrder.filter((shape) => shape !== settings.shape && settings.alsoShapes.includes(shape))];
}

/**
 * Turns one shape on or off in a multi-shape pick, keeping at least one. The
 * first picked shape (in 16:9, 9:16, 1:1, 4:5 order) becomes the main one.
 */
export function toggleExportShape(settings: Pick<ExportSettings, "shape" | "alsoShapes">, shape: ExportShape): Pick<ExportSettings, "shape" | "alsoShapes"> {
  const picked = new Set([settings.shape, ...settings.alsoShapes]);
  if (picked.has(shape)) {
    if (picked.size === 1) return { shape: settings.shape, alsoShapes: settings.alsoShapes };
    picked.delete(shape);
  } else {
    picked.add(shape);
  }
  const ordered = exportShapeOrder.filter((candidate) => picked.has(candidate));
  return { shape: ordered[0], alsoShapes: ordered.slice(1) };
}

/**
 * The file name for one shape of a multi-shape export. A name the user typed
 * stays as it is for the main shape and gets "-vertical", "-square" or
 * "-portrait" for the others; default names are built per shape.
 */
export function shapeFileName(baseStem: string, settings: ExportSettings, shape: ExportShape, picked: boolean): string {
  const stem = picked
    ? `${baseStem}${shape === settings.shape ? "" : getExtraShapeFileSuffix(shape)}`
    : exportFileStem(baseStem, { ...settings, shape }, false);
  return `${stem}.${settings.format}`;
}

export function joinExportPath(directory: string, fileName: string): string {
  const separator = directory.includes("\\") ? "\\" : "/";
  return directory.endsWith(separator) ? `${directory}${fileName}` : `${directory}${separator}${fileName}`;
}

/** "Videos › Open Video Craft": the last two folders of a path. */
export function describeFolder(directory: string): string {
  const parts = directory.split(/[\\/]+/).filter(Boolean);
  return parts.slice(-2).join(" › ");
}

/** Output length once speed effects inside the range are applied. */
export function outputDurationFor(
  range: { start: number; end: number },
  speedEffects: Array<{ start: number; end: number; rate: number }>
): number {
  let duration = Math.max(0, range.end - range.start);
  for (const effect of speedEffects) {
    const overlap = Math.min(range.end, effect.end) - Math.max(range.start, effect.start);
    if (overlap > 0 && effect.rate > 0) duration -= overlap * (1 - 1 / effect.rate);
  }
  return Math.max(0, duration);
}

const settingsStorageKey = "open-video-craft:export-settings";

/** The last settings used, so the next export starts where the user left off. */
export function loadExportSettings(storage: Pick<Storage, "getItem"> | null = safeLocalStorage()): ExportSettings {
  try {
    const raw = storage?.getItem(settingsStorageKey);
    if (!raw) return defaultExportSettings;
    const parsed = JSON.parse(raw) as Partial<ExportSettings>;
    return {
      format: pick(parsed.format, ["mp4", "webm", "mov", "gif", "mp3"], defaultExportSettings.format),
      resolution: pick(parsed.resolution, ["720p", "1080p", "1440p", "2160p"], defaultExportSettings.resolution),
      frameRate: pick(parsed.frameRate, [30, 60], defaultExportSettings.frameRate),
      quality: pick(parsed.quality, ["small", "balanced", "best"], defaultExportSettings.quality),
      shape: pick(parsed.shape, ["wide", "tall", "square", "portrait"], defaultExportSettings.shape),
      alsoShapes: Array.isArray(parsed.alsoShapes)
        ? exportShapeOrder.filter((shape) => parsed.alsoShapes?.includes(shape) && shape !== parsed.shape)
        : [],
      subtitleMode: pick(parsed.subtitleMode, ["burn-in", "sidecar", "tracks", "none"], defaultExportSettings.subtitleMode),
      // A selection belongs to one moment of editing; start each export whole.
      range: "all",
      thumbnail: typeof parsed.thumbnail === "boolean" ? parsed.thumbnail : defaultExportSettings.thumbnail,
      chapters: typeof parsed.chapters === "boolean" ? parsed.chapters : defaultExportSettings.chapters,
      chaptersText: typeof parsed.chaptersText === "boolean" ? parsed.chaptersText : defaultExportSettings.chaptersText
    };
  } catch {
    return defaultExportSettings;
  }
}

export function saveExportSettings(settings: ExportSettings, storage: Pick<Storage, "setItem"> | null = safeLocalStorage()): void {
  try {
    storage?.setItem(settingsStorageKey, JSON.stringify(settings));
  } catch {
    // Storage full or blocked: the next export simply starts from defaults.
  }
}

function pick<T>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? value as T : fallback;
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
