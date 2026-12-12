/**
 * Clean up audio: noise removal and loudness levelling for the voice, and
 * music that drops while someone talks. Export applies these with FFmpeg
 * (afftdn, loudnorm, a volume envelope on the music).
 */
import type { TimeRange } from "./cleanup";
import type { ClipAudioCleanup, LoudnessTarget, MusicDucking, VoiceCleanup } from "./types";

export const loudnessTargets: readonly LoudnessTarget[] = [-14, -16, -23];

export const defaultVoiceCleanup: VoiceCleanup = { noise: false, noiseAmount: 50, loudness: false, target: -14 };
export const defaultMusicDucking: MusicDucking = { enabled: false, amount: 12 };

/** Below this the export check says the voice is quiet. */
export const quietVoiceLufs = -20;

/** Music starts dropping this long before speech, and comes back over this long after. */
export const duckAttackSeconds = 0.2;
export const duckReleaseSeconds = 0.5;
/** Pauses shorter than this keep the music down, so it doesn't pump between words. */
export const duckHoldSeconds = 0.8;

/** FFmpeg afftdn noise reduction, in dB, for the Amount slider (0–100). */
export function getNoiseReductionDb(amount: number): number {
  return Math.round(4 + Math.min(100, Math.max(0, amount)) * 0.2);
}

export function isValidVoiceCleanup(value: unknown): value is VoiceCleanup {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.noise === "boolean" && typeof item.loudness === "boolean" &&
    typeof item.noiseAmount === "number" && item.noiseAmount >= 0 && item.noiseAmount <= 100 &&
    loudnessTargets.includes(item.target as LoudnessTarget);
}

export function isValidMusicDucking(value: unknown): value is MusicDucking {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.enabled === "boolean" && typeof item.amount === "number" && item.amount >= 3 && item.amount <= 24;
}

export function isValidClipCleanup(value: unknown): value is ClipAudioCleanup {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (item.noise === undefined || typeof item.noise === "boolean") &&
    (item.loudness === undefined || typeof item.loudness === "boolean");
}

/** The voice is every sound that isn't music or the recorded system audio. */
export function isVoiceItem(itemId: string, projectId: string, backgroundAudioIds: readonly string[]): boolean {
  return itemId !== `${projectId}:system-audio` && !backgroundAudioIds.includes(itemId);
}

/** Speech ranges joined across short pauses: where the music stays down. */
export function getDuckRanges(speech: readonly TimeRange[]): TimeRange[] {
  const ranges: TimeRange[] = [];
  for (const range of [...speech].sort((a, b) => a.start - b.start)) {
    const last = ranges[ranges.length - 1];
    if (last && range.start - last.end < duckHoldSeconds) last.end = Math.max(last.end, range.end);
    else ranges.push({ ...range });
  }
  return ranges;
}

/** How far down the music is at `time`: 0 = full volume, 1 = lowered all the way. */
export function getDuckDepth(ranges: readonly TimeRange[], time: number): number {
  let depth = 0;
  for (const range of ranges) {
    const rise = (time - (range.start - duckAttackSeconds)) / duckAttackSeconds;
    const fall = (range.end + duckReleaseSeconds - time) / duckReleaseSeconds;
    depth = Math.max(depth, Math.min(1, Math.max(0, Math.min(rise, fall))));
  }
  return depth;
}

/** Music gain at `time`, as a linear factor. */
export function getDuckGain(ranges: readonly TimeRange[], time: number, amountDb: number): number {
  const floor = 10 ** (-amountDb / 20);
  return 1 - (1 - floor) * getDuckDepth(ranges, time);
}
