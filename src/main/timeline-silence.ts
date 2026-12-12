/**
 * Where a saved timeline has sound, in timeline seconds. Clean up and the
 * remove_pauses operation turn the gaps between these ranges into pause cuts.
 *
 * Each audio file is scanned once with FFmpeg's silencedetect (cached by file
 * size and modification time), then mapped through every clip that plays it.
 * Muted clips and background music don't count as sound.
 */
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { collectTimelineSources } from "./composition-export";
import { mediaHasAudio, resolveFfmpegPath } from "./ffmpeg";
import { getEffectiveAudioLevel, mergeRanges } from "../shared/editor-domain";
import type { EditorStateSnapshot, TimeRange } from "../shared/editor-domain";
import type { EditorProjectStateFile, ProjectFile } from "../shared/types";

/** Quieter than this counts as silence; a little above typical room noise. */
const silenceThresholdDb = -38;
/** Silences shorter than this are ignored by FFmpeg; the pause length is applied later. */
const minimumSilenceSeconds = 0.25;

const silenceCache = new Map<string, { key: string; silences: TimeRange[] }>();

export interface TimelineAudibility {
  /** The end of the last clip, in seconds. */
  duration: number;
  /** Merged ranges where at least one clip has sound. */
  audible: TimeRange[];
}

export type AudibilityState = Pick<EditorStateSnapshot, "timelineSegments" | "backgroundAudioIds" | "audioLevels">;

export async function findTimelineAudibleRanges(input: {
  rootPath: string;
  project: ProjectFile;
  document: Pick<EditorProjectStateFile, "imports"> & { state: AudibilityState };
  /** Media imported since the last save, which the saved document doesn't list yet. */
  resolveUnsavedImport?: (itemId: string) => string | null;
  /** Only clips of these items count (music ducking listens to the voice alone). */
  include?: (itemId: string) => boolean;
}): Promise<TimelineAudibility> {
  const { state } = input.document;
  const sources = collectTimelineSources(input.rootPath, input.project, input.document);
  for (const segment of state.timelineSegments) {
    if (sources.has(segment.itemId)) continue;
    const unsaved = input.resolveUnsavedImport?.(segment.itemId);
    // The kind isn't known yet; a file with no sound track is skipped below.
    if (unsaved) sources.set(segment.itemId, { path: unsaved, kind: "video" });
  }
  const music = new Set(state.backgroundAudioIds);
  const duration = state.timelineSegments.reduce((maximum, segment) => Math.max(maximum, segment.end), 0);
  const audible: TimeRange[] = [];

  for (const segment of state.timelineSegments) {
    if (music.has(segment.itemId)) continue;
    if (input.include && !input.include(segment.itemId)) continue;
    const source = sources.get(segment.itemId);
    if (!source || source.kind === "image") continue;
    // Clips on Video 2 and above are silent.
    if (segment.track === "overlay") continue;
    const level = getEffectiveAudioLevel(state.audioLevels, segment.itemId, segment.track === "audio" ? segment.lane : null);
    if (level.muted || level.volume <= 0) continue;
    if (source.kind === "video" && !(await mediaHasAudio(source.path))) continue;
    const silences = await readSilences(source.path);
    audible.push(...mapAudibleRanges(segment, silences));
  }
  return { duration, audible: mergeRanges(audible) };
}

/** A clip's sound in timeline time: its span minus the file's silences. */
export function mapAudibleRanges(
  segment: { start: number; end: number; sourceStart: number },
  silences: readonly TimeRange[]
): TimeRange[] {
  const sourceEnd = segment.sourceStart + segment.end - segment.start;
  const ranges: TimeRange[] = [];
  let cursor = segment.sourceStart;
  for (const silence of mergeRanges(silences)) {
    if (silence.end <= cursor) continue;
    if (silence.start >= sourceEnd) break;
    if (silence.start > cursor) ranges.push({ start: cursor, end: silence.start });
    cursor = Math.max(cursor, silence.end);
  }
  if (cursor < sourceEnd) ranges.push({ start: cursor, end: sourceEnd });
  const offset = segment.start - segment.sourceStart;
  return ranges.map((range) => ({ start: range.start + offset, end: range.end + offset }));
}

/** Parses silencedetect output; a silence still open at the end runs to the end of the file. */
export function parseSilenceDetectOutput(output: string): TimeRange[] {
  const silences: TimeRange[] = [];
  let openStart: number | null = null;
  for (const match of output.matchAll(/silence_(start|end):\s*(-?[\d.]+)/g)) {
    const time = Math.max(0, Number(match[2]));
    if (match[1] === "start") openStart = time;
    else if (openStart !== null) {
      if (time > openStart) silences.push({ start: openStart, end: time });
      openStart = null;
    }
  }
  if (openStart !== null) silences.push({ start: openStart, end: Number.POSITIVE_INFINITY });
  return silences;
}

async function readSilences(filePath: string): Promise<TimeRange[]> {
  const stats = await fs.stat(filePath);
  const key = `${stats.size}:${stats.mtimeMs}`;
  const cached = silenceCache.get(filePath);
  if (cached?.key === key) return cached.silences;
  const output = await runSilenceDetect(filePath);
  const silences = parseSilenceDetectOutput(output);
  silenceCache.set(filePath, { key, silences });
  return silences;
}

function runSilenceDetect(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveFfmpegPath(), [
      "-hide_banner", "-nostdin", "-i", filePath, "-vn",
      "-af", `silencedetect=noise=${silenceThresholdDb}dB:d=${minimumSilenceSeconds}`,
      "-f", "null", "-"
    ], { windowsHide: true });
    // Keep only the silencedetect lines so a long recording can't grow this without bound.
    let lines = "";
    let partial = "";
    child.stderr.on("data", (chunk: Buffer) => {
      const text = partial + chunk.toString("utf8");
      const parts = text.split(/\r?\n|\r/);
      partial = parts.pop() ?? "";
      for (const line of parts) if (line.includes("silence_")) lines += `${line}\n`;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (partial.includes("silence_")) lines += partial;
      if (code === 0) resolve(lines);
      else reject(new Error(`Couldn't read the sound in ${filePath}.`));
    });
  });
}
