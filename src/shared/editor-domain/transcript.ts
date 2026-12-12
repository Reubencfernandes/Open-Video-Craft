/**
 * Edit by transcript: the recording's words in source time, so a sentence
 * cut from the timeline can still be shown (struck through) and brought back.
 * A word is on the timeline when a video clip of the recording covers its
 * middle; its timeline time follows from that clip.
 */
import type { SubtitleSegment, SubtitleWord, TimelineSegment, Transcript, TranscriptSentence, TranscriptWord } from "./types";

export interface TimeSpan { start: number; end: number }

export interface TranscriptWordView {
  /** Position in the whole transcript, counting cut words. */
  index: number;
  text: string;
  /** Timeline time; null when the word is cut. */
  start: number | null;
  end: number | null;
}

export interface TranscriptSentenceView {
  id: string;
  text: string;
  /** Timeline time of the first word still in the video. */
  start: number | null;
  cut: boolean;
  partlyCut: boolean;
  words: TranscriptWordView[];
}

/** Cut padding: at most this much silence goes with a cut word on each side. */
export const transcriptCutPadding = 0.25;

const sourceEnd = (segment: TimelineSegment) => segment.sourceStart + (segment.end - segment.start);

/** The recording's pieces on the video track, in timeline order. */
export function getRecordingPieces(segments: readonly TimelineSegment[], itemId: string): TimelineSegment[] {
  return segments.filter((segment) => segment.track === "video" && segment.itemId === itemId).sort((a, b) => a.start - b.start);
}

/** Where a moment of the recording plays on the timeline, if it does. */
export function sourceToTimeline(pieces: readonly TimelineSegment[], time: number): { at: number; piece: TimelineSegment } | null {
  for (const piece of pieces) {
    if (time >= piece.sourceStart - 1e-6 && time < sourceEnd(piece) - 1e-6) return { at: piece.start + (time - piece.sourceStart), piece };
  }
  return null;
}

function pictureAt(segments: readonly TimelineSegment[], time: number): TimelineSegment | null {
  return segments
    .filter((segment) => segment.track === "video" && time >= segment.start && time < segment.end)
    .sort((a, b) => a.lane - b.lane)[0] ?? null;
}

function cleanWord(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * The transcript of the recording that plays under most of the subtitles,
 * from their word timings (a line without word timings counts as one word).
 */
export function createTranscript(subtitles: readonly SubtitleSegment[], segments: readonly TimelineSegment[]): Transcript | null {
  const ordered = [...subtitles].sort((a, b) => a.start - b.start);
  const mapped = ordered.map((line) => {
    const words: SubtitleWord[] = line.words?.length ? line.words : [{ start: line.start, end: line.end, text: line.text }];
    return {
      id: line.id,
      words: words.flatMap((word) => {
        const text = cleanWord(word.text);
        const piece = text ? pictureAt(segments, (word.start + word.end) / 2) : null;
        if (!piece) return [];
        const start = piece.sourceStart + (Math.max(word.start, piece.start) - piece.start);
        const end = piece.sourceStart + (Math.min(word.end, piece.end) - piece.start);
        return end > start ? [{ itemId: piece.itemId, word: { start, end, text } }] : [];
      })
    };
  });
  const counts = new Map<string, number>();
  for (const line of mapped) for (const word of line.words) counts.set(word.itemId, (counts.get(word.itemId) ?? 0) + 1);
  const itemId = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!itemId) return null;
  const sentences: TranscriptSentence[] = mapped
    .map((line) => ({ id: line.id, words: line.words.filter((word) => word.itemId === itemId).map((word) => word.word) }))
    .filter((sentence) => sentence.words.length > 0);
  return sentences.length > 0 ? { itemId, sentences } : null;
}

export function getTranscriptView(transcript: Transcript, segments: readonly TimelineSegment[]): TranscriptSentenceView[] {
  const pieces = getRecordingPieces(segments, transcript.itemId);
  let index = 0;
  return transcript.sentences.map((sentence) => {
    const words = sentence.words.map((word): TranscriptWordView => {
      const at = sourceToTimeline(pieces, (word.start + word.end) / 2);
      const view: TranscriptWordView = { index: index++, text: word.text, start: null, end: null };
      if (at) {
        view.start = Math.max(at.piece.start, at.piece.start + (word.start - at.piece.sourceStart));
        view.end = Math.min(at.piece.end, at.piece.start + (word.end - at.piece.sourceStart));
      }
      return view;
    });
    const present = words.filter((word) => word.start !== null);
    return {
      id: sentence.id,
      text: sentence.words.map((word) => word.text).join(" "),
      start: present[0]?.start ?? null,
      cut: present.length === 0,
      partlyCut: present.length > 0 && present.length < words.length,
      words
    };
  });
}

/**
 * Timeline ranges that cut the chosen words (by transcript index). Each run of
 * neighbouring words becomes one range, padded into the silence around it but
 * never into a word that stays.
 */
export function getWordCutRanges(view: readonly TranscriptSentenceView[], chosen: ReadonlySet<number>): TimeSpan[] {
  const present = view.flatMap((sentence) => sentence.words).filter((word) => word.start !== null && word.end !== null)
    .sort((a, b) => a.start! - b.start!);
  const ranges: TimeSpan[] = [];
  let run: { first: number; last: number } | null = null;
  const close = () => {
    if (!run) return;
    const first = present[run.first];
    const last = present[run.last];
    const before = present[run.first - 1];
    const after = present[run.last + 1];
    const start = first.start! - Math.min(transcriptCutPadding, before ? Math.max(0, first.start! - before.end!) / 2 : transcriptCutPadding);
    const end = last.end! + Math.min(transcriptCutPadding, after ? Math.max(0, after.start! - last.end!) / 2 : transcriptCutPadding);
    ranges.push({ start: Math.max(0, start), end });
    run = null;
  };
  present.forEach((word, position) => {
    if (!chosen.has(word.index)) {
      close();
      return;
    }
    if (run) run.last = position;
    else run = { first: position, last: position };
  });
  close();
  return ranges;
}

/** Seconds of the recording, between its first and last word, that aren't in the video. */
export function getTranscriptCutSeconds(transcript: Transcript, segments: readonly TimelineSegment[]): number {
  const words = transcript.sentences.flatMap((sentence) => sentence.words);
  if (words.length === 0) return 0;
  const from = Math.min(...words.map((word) => word.start));
  const to = Math.max(...words.map((word) => word.end));
  const covered = getRecordingPieces(segments, transcript.itemId)
    .map((piece) => [Math.max(from, piece.sourceStart), Math.min(to, sourceEnd(piece))] as const)
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let reached = from;
  for (const [start, end] of covered) {
    if (end <= reached) continue;
    total += end - Math.max(start, reached);
    reached = end;
  }
  return Math.max(0, to - from - total);
}

/** Plain text of the chosen words, for Copy. */
export function getTranscriptText(view: readonly TranscriptSentenceView[], chosen: ReadonlySet<number>): string {
  return view.map((sentence) => sentence.words.filter((word) => chosen.has(word.index)).map((word) => word.text).join(" "))
    .filter(Boolean).join(" ");
}

/** Transcript indexes of words in sentences (optionally a word range within each, 0-based and inclusive). */
export function getTranscriptIndexes(
  view: readonly TranscriptSentenceView[],
  picks: ReadonlyArray<{ sentenceId: string; fromWord?: number; toWord?: number }>
): Set<number> {
  const chosen = new Set<number>();
  for (const pick of picks) {
    const sentence = view.find((item) => item.id === pick.sentenceId);
    if (!sentence) throw new Error(`Unknown sentence "${pick.sentenceId}"; use the ids from get_transcript.`);
    const from = pick.fromWord ?? 0;
    const to = pick.toWord ?? sentence.words.length - 1;
    if (from < 0 || to >= sentence.words.length || to < from) {
      throw new Error(`Sentence "${pick.sentenceId}" has words 0–${sentence.words.length - 1}.`);
    }
    for (let word = from; word <= to; word += 1) chosen.add(sentence.words[word].index);
  }
  return chosen;
}

/** Search the transcript: each hit with its sentence and the timeline time to jump to. */
export function searchTranscript(view: readonly TranscriptSentenceView[], query: string): Array<{ sentenceId: string; index: number; time: number | null }> {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) return [];
  return view.flatMap((sentence) => sentence.words
    .filter((word) => word.text.toLowerCase().includes(needle))
    .map((word) => ({ sentenceId: sentence.id, index: word.index, time: word.start })));
}

/** The transcript as the assistant reads it: sentence ids, word numbers (n), timeline times. */
export function describeTranscript(state: {
  transcript?: Transcript | null;
  subtitles: readonly SubtitleSegment[];
  timelineSegments: readonly TimelineSegment[];
}) {
  const transcript = state.transcript ?? createTranscript(state.subtitles, state.timelineSegments);
  if (!transcript) return { sentences: [], note: "There is no transcript yet: generate subtitles first." };
  const round = (time: number) => Math.round(time * 100) / 100;
  return {
    sentences: getTranscriptView(transcript, state.timelineSegments).map((sentence) => ({
      id: sentence.id,
      text: sentence.text,
      start: sentence.start === null ? null : round(sentence.start),
      cut: sentence.cut,
      words: sentence.words.map((word, n) => word.start === null
        ? { n, text: word.text, cut: true }
        : { n, text: word.text, start: round(word.start) })
    }))
  };
}

export function isTranscript(value: unknown): value is Transcript {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<Transcript>;
  return typeof candidate.itemId === "string" && candidate.itemId.length > 0 && Array.isArray(candidate.sentences)
    && candidate.sentences.every((sentence) => !!sentence && typeof sentence.id === "string" && Array.isArray(sentence.words)
      && sentence.words.every(isTranscriptWord));
}

function isTranscriptWord(value: unknown): value is TranscriptWord {
  const word = value as Partial<TranscriptWord> | null;
  return !!word && typeof word.text === "string" && Number.isFinite(word.start) && Number.isFinite(word.end) && word.end! >= word.start!;
}
