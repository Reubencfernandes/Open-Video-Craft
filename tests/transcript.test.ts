import { describe, expect, it } from "vitest";
import {
  applyEditorOperations,
  createDefaultEditorState,
  createTranscript,
  describeTranscript,
  getTranscriptText,
  getTranscriptView,
  getWordCutRanges,
  searchTranscript,
  validateEditorStateSnapshot
} from "../src/shared/editor-domain";
import type { EditorStateSnapshot, SubtitleSegment, TimelineSegment } from "../src/shared/editor-domain";

const words = (list: Array<[string, number, number]>) => list.map(([text, start, end]) => ({ text, start, end }));
const subtitles: SubtitleSegment[] = [
  { id: "s1", start: 0.5, end: 2, text: "Hi there friend", words: words([["Hi", 0.5, 0.8], ["there", 0.9, 1.3], ["friend", 1.4, 2]]) },
  { id: "s2", start: 3, end: 4.5, text: "Sorry wrong tab", words: words([["Sorry", 3, 3.5], ["wrong", 3.6, 4], ["tab", 4.1, 4.5]]) },
  { id: "s3", start: 6, end: 7.5, text: "Click create key", words: words([["Click", 6, 6.5], ["create", 6.6, 7], ["key", 7.1, 7.5]]) }
];
const clip = (patch: Partial<TimelineSegment>): TimelineSegment =>
  ({ id: "screen-1", itemId: "p:screen", track: "video", lane: 0, start: 0, end: 20, sourceStart: 0, ...patch });

function recording(): EditorStateSnapshot {
  return {
    ...createDefaultEditorState(),
    subtitles,
    backgroundAudioIds: ["p:music"],
    trimRange: { start: 0, end: 20 },
    timelineSegments: [
      clip({}),
      clip({ id: "mic-1", itemId: "p:audio", track: "audio" }),
      clip({ id: "music-1", itemId: "p:music", track: "audio", lane: 1 })
    ]
  };
}

const pieces = (state: EditorStateSnapshot, itemId: string) => state.timelineSegments
  .filter((segment) => segment.itemId === itemId)
  .sort((a, b) => a.start - b.start)
  .map(({ start, end, sourceStart }) => [round(start), round(end), round(sourceStart)]);
const round = (value: number) => Math.round(value * 1000) / 1000;

describe("edit by transcript", () => {
  it("keeps the recording's words in source time", () => {
    const transcript = createTranscript(subtitles, recording().timelineSegments)!;
    expect(transcript.itemId).toBe("p:screen");
    expect(transcript.sentences.map((sentence) => sentence.id)).toEqual(["s1", "s2", "s3"]);
    const view = getTranscriptView(transcript, recording().timelineSegments);
    expect(view[1]).toMatchObject({ id: "s2", text: "Sorry wrong tab", start: 3, cut: false });
    // Cut padding: a quarter second of silence each side, never into a kept word.
    expect(getWordCutRanges(view, new Set([3, 4, 5]))).toEqual([{ start: 2.75, end: 4.75 }]);
    expect(getTranscriptText(view, new Set([4, 5, 6]))).toBe("wrong tab Click");
    expect(searchTranscript(view, "key")).toEqual([{ sentenceId: "s3", index: 8, time: 7.1 }]);
  });

  it("cuts a sentence from video and mic, and brings it back", () => {
    let state = applyEditorOperations(recording(), [{ type: "cut_words", cuts: [{ sentenceId: "s2" }] }]).state;
    expect(pieces(state, "p:screen")).toEqual([[0, 2.75, 0], [2.75, 18, 4.75]]);
    expect(pieces(state, "p:audio")).toEqual([[0, 2.75, 0], [2.75, 18, 4.75]]);
    // Music plays straight through, two seconds shorter.
    expect(pieces(state, "p:music")).toEqual([[0, 18, 0]]);
    expect(state.subtitles.map((line) => line.id)).toEqual(["s1", "s3"]);
    expect(state.subtitles[1].start).toBe(4);
    expect(validateEditorStateSnapshot(state)).toBe(true);
    const view = getTranscriptView(state.transcript!, state.timelineSegments);
    expect(view.map((sentence) => sentence.cut)).toEqual([false, true, false]);

    state = applyEditorOperations(state, [{ type: "restore_words", sentenceIds: ["s2"] }]).state;
    expect(pieces(state, "p:screen")).toEqual([[0, 20, 0]]);
    expect(pieces(state, "p:audio")).toEqual([[0, 20, 0]]);
    expect(pieces(state, "p:music")).toEqual([[0, 20, 0]]);
    expect(state.subtitles.map((line) => [line.id, line.start, line.text])).toEqual([
      ["s1", 0.5, "Hi there friend"], ["s2", 3, "Sorry wrong tab"], ["s3", 6, "Click create key"]
    ]);
    expect(state.trimRange).toEqual({ start: 0, end: 20 });
  });

  it("cuts single words and brings back one of two neighbouring cuts", () => {
    let state = applyEditorOperations(recording(), [{ type: "cut_words", cuts: [{ sentenceId: "s3", fromWord: 1, toWord: 2 }] }]).state;
    expect(state.subtitles.find((line) => line.id === "s3")?.text).toBe("Click");

    state = applyEditorOperations(recording(), [{ type: "cut_words", cuts: [{ sentenceId: "s1" }, { sentenceId: "s2" }] }]).state;
    // Neighbouring sentences go in one cut: 0.25 s of lead-in stays.
    expect(pieces(state, "p:screen")).toEqual([[0, 0.25, 0], [0.25, 15.5, 4.75]]);
    state = applyEditorOperations(state, [{ type: "restore_words", sentenceIds: ["s2"] }]).state;
    // Only "Sorry wrong tab" returns, from halfway through the pause before it.
    expect(pieces(state, "p:screen")).toEqual([[0, 0.25, 0], [0.25, 17.75, 2.5]]);
    const view = getTranscriptView(state.transcript!, state.timelineSegments);
    expect(view.map((sentence) => sentence.cut)).toEqual([true, false, false]);
    expect(view[1].start).toBe(0.75);

    state = applyEditorOperations(state, [{ type: "restore_words" }]).state;
    expect(pieces(state, "p:screen")).toEqual([[0, 20, 0]]);
    expect(state.subtitles.map((line) => line.id)).toEqual(["s1", "s2", "s3"]);
  });

  it("tells the assistant about sentences and refuses unknown ones", () => {
    const state = applyEditorOperations(recording(), [{ type: "cut_words", cuts: [{ sentenceId: "s2", fromWord: 0, toWord: 0 }] }]).state;
    const described = describeTranscript(state);
    expect(described.sentences[1]).toEqual({
      // "Sorry" goes with 0.25 s of the pause before it but only half the 0.1 s after: 0.8 s in all.
      id: "s2", text: "Sorry wrong tab", start: 2.8, cut: false,
      words: [{ n: 0, text: "Sorry", cut: true }, { n: 1, text: "wrong", start: 2.8 }, { n: 2, text: "tab", start: 3.3 }]
    });
    expect(() => applyEditorOperations(state, [{ type: "cut_words", cuts: [{ sentenceId: "nope" }] }])).toThrow(/Unknown sentence "nope"/);
    expect(() => applyEditorOperations(state, [{ type: "cut_words", cuts: [{ sentenceId: "s1", fromWord: 2, toWord: 5 }] }])).toThrow(/words 0–2/);
    expect(() => applyEditorOperations(createDefaultEditorState(), [{ type: "cut_words", cuts: [{ sentenceId: "s1" }] }]))
      .toThrow(/needs subtitles/);
  });
});
