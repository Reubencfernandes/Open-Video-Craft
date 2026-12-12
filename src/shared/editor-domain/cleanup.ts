/**
 * Clean up: finds long pauses and filler words and turns them into ripple
 * cuts. Shared by the editor's Clean up tool and the agent operations
 * remove_pauses / remove_filler_words, so both cut exactly the same spans.
 *
 * Pauses come from audible ranges in timeline time (the main process measures
 * them with FFmpeg); filler words come from the transcript's word timings.
 */
import type { FillerWordKey, SubtitleSegment, SubtitleWord } from "./types";

export interface TimeRange { start: number; end: number }

export const fillerWordKeys: readonly FillerWordKey[] = ["um", "uh", "like", "you-know", "so"];
export const fillerWordLabels: Record<FillerWordKey, string> = {
  um: "um",
  uh: "uh",
  like: "like",
  "you-know": "you know",
  so: "so"
};
/** "like", "you know" and "so" are often real words, so they start off. */
export const defaultFillerWords: readonly FillerWordKey[] = ["um", "uh"];

export interface PauseOptions {
  /** Only silences at least this long, in seconds, are cut. */
  minDuration: number;
  /** Seconds of silence kept next to speech on each side of a cut. */
  padding: number;
}

export const defaultPauseOptions: PauseOptions = { minDuration: 1, padding: 0.15 };
export const pauseMinDurationRange = { min: 0.4, max: 3, step: 0.1 } as const;
export const pausePaddingRange = { min: 0, max: 0.5, step: 0.05 } as const;

export interface CleanupCandidate {
  id: string;
  kind: "pause" | "filler";
  /** The span that is cut, in timeline seconds. */
  start: number;
  end: number;
  /** The silence length for a pause; the spoken text for a filler word. */
  label: string;
  word?: FillerWordKey;
  /** False when the word reads as part of the sentence: it is listed, but kept unless ticked. */
  suggested: boolean;
  note?: string;
}

/** Sorts and merges touching or overlapping ranges. */
export function mergeRanges(ranges: readonly TimeRange[], tolerance = 0): TimeRange[] {
  const sorted = ranges
    // An end of Infinity is allowed: silence that runs to the end of a file.
    .filter((range) => Number.isFinite(range.start) && !Number.isNaN(range.end) && range.end > range.start)
    .map((range) => ({ start: range.start, end: range.end }))
    .sort((a, b) => a.start - b.start);
  const merged: TimeRange[] = [];
  for (const range of sorted) {
    const previous = merged.at(-1);
    if (previous && range.start <= previous.end + tolerance) previous.end = Math.max(previous.end, range.end);
    else merged.push(range);
  }
  return merged;
}

/** The parts of [start, end] that none of the ranges cover. */
export function complementRanges(ranges: readonly TimeRange[], start: number, end: number): TimeRange[] {
  const gaps: TimeRange[] = [];
  let cursor = start;
  for (const range of mergeRanges(ranges)) {
    if (range.end <= cursor) continue;
    if (range.start >= end) break;
    if (range.start > cursor) gaps.push({ start: cursor, end: range.start });
    cursor = Math.max(cursor, range.end);
  }
  if (cursor < end) gaps.push({ start: cursor, end });
  return gaps;
}

/**
 * Silences of at least `minDuration`, shrunk by `padding` next to speech.
 * Silence at the very start or end of the video is cut right to the edge.
 */
export function findPauseCandidates(
  audible: readonly TimeRange[],
  duration: number,
  options: PauseOptions
): CleanupCandidate[] {
  if (!(duration > 0)) return [];
  const padding = Math.max(0, options.padding);
  return complementRanges(audible, 0, duration).flatMap((silence): CleanupCandidate[] => {
    const length = silence.end - silence.start;
    if (length + 1e-6 < options.minDuration) return [];
    const start = silence.start <= 1e-3 ? 0 : silence.start + padding;
    const end = silence.end >= duration - 1e-3 ? duration : silence.end - padding;
    if (end - start < 0.1) return [];
    return [{
      id: `pause-${Math.round(silence.start * 1000)}`,
      kind: "pause",
      start: round(start),
      end: round(end),
      label: `Pause · ${formatPauseLength(length)}`,
      suggested: true
    }];
  });
}

/**
 * Filler words in the transcript. "um" and "uh" are always fillers; "like",
 * "so" and "you know" only count when commas set them apart, otherwise
 * "like" is listed as kept and the others are left alone.
 */
export function findFillerCandidates(
  subtitles: readonly SubtitleSegment[],
  keys: readonly FillerWordKey[] = fillerWordKeys
): CleanupCandidate[] {
  const wanted = new Set(keys);
  const words = subtitles
    .flatMap((segment) => (segment.words ?? []).map((word, index, list) => ({
      word,
      first: index === 0,
      last: index === list.length - 1
    })))
    .filter(({ word }) => Number.isFinite(word.start) && Number.isFinite(word.end) && word.end > word.start)
    .sort((a, b) => a.word.start - b.word.start);
  const candidates: CleanupCandidate[] = [];

  for (let index = 0; index < words.length; index += 1) {
    const { word } = words[index];
    const text = normalizeWord(word.text);
    const previous = words[index - 1]?.word;
    const next = words[index + 1];
    let key: FillerWordKey | null = null;
    let suggested = true;
    let note: string | undefined;
    let endWord: SubtitleWord = word;
    let following = next?.word;

    if (/^(?:u+m+|e+r+m+|h+m+|m{2,})$/.test(text)) key = "um";
    else if (/^(?:u+h+|e+r+|a+h{2,})$/.test(text)) key = "uh";
    else if (text === "like") {
      key = "like";
      suggested = endsWithComma(word.text) || (previous !== undefined && endsWithComma(previous.text));
      if (!suggested) note = "kept, it’s part of the sentence";
    } else if (text === "so") {
      if (!endsWithComma(word.text)) continue;
      key = "so";
    } else if (text === "you" && next && normalizeWord(next.word.text) === "know") {
      if (!(endsWithPause(next.word.text) || next.last)) continue;
      key = "you-know";
      endWord = next.word;
      following = words[index + 2]?.word;
      index += 1;
    }
    if (!key || !wanted.has(key)) continue;

    const range = cutAroundWords(word, endWord, previous, following);
    if (range.end - range.start < 0.05) continue;
    candidates.push({
      id: `filler-${Math.round(word.start * 1000)}`,
      kind: "filler",
      start: round(range.start),
      end: round(range.end),
      label: key === "you-know" ? `${cleanWord(word.text)} ${cleanWord(endWord.text)}` : cleanWord(word.text),
      word: key,
      suggested,
      ...(note ? { note } : {})
    });
  }
  return candidates;
}

/** How many filler words of each kind the transcript has (kept ones included). */
export function countFillerWords(candidates: readonly CleanupCandidate[]): Record<FillerWordKey, number> {
  const counts = { um: 0, uh: 0, like: 0, "you-know": 0, so: 0 } satisfies Record<FillerWordKey, number>;
  for (const candidate of candidates) if (candidate.word) counts[candidate.word] += 1;
  return counts;
}

/** The merged spans to cut for the chosen candidates. */
export function cleanupCutRanges(candidates: readonly CleanupCandidate[]): TimeRange[] {
  return mergeRanges(candidates, 0.02);
}

/** Seconds the video gets shorter by cutting these ranges. */
export function cutRangesLength(ranges: readonly TimeRange[]): number {
  return mergeRanges(ranges).reduce((total, range) => total + range.end - range.start, 0);
}

function cutAroundWords(
  first: SubtitleWord,
  last: SubtitleWord,
  previous: SubtitleWord | undefined,
  next: SubtitleWord | undefined
): TimeRange {
  // Take a little air before the word, and the breath after it up to just
  // before the next word, without ever eating into a neighbour.
  const start = previous
    ? Math.min(first.start, Math.max(previous.end + 0.02, first.start - 0.03))
    : Math.max(0, first.start - 0.03);
  const end = next
    ? Math.max(last.end, Math.min(next.start - 0.05, last.end + 0.2))
    : last.end + 0.03;
  return { start: Math.max(0, start), end: next ? Math.min(end, next.start) : end };
}

function normalizeWord(text: string): string {
  return text.toLowerCase().replace(/[^a-z']/g, "");
}

function cleanWord(text: string): string {
  return text.trim().replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, "").toLowerCase();
}

function endsWithComma(text: string): boolean {
  return /[,;—–]\s*$/.test(text);
}

function endsWithPause(text: string): boolean {
  return /[,;.!?…—–]\s*$/.test(text);
}

function formatPauseLength(seconds: number): string {
  return `${seconds.toFixed(1)} s`;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
