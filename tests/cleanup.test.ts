import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
  applyCleanupCuts,
  applyEditorOperations,
  cleanupCutRanges,
  countFillerWords,
  createDefaultEditorState,
  findFillerCandidates,
  findPauseCandidates
} from "../src/shared/editor-domain";
import type { EditorStateSnapshot, SubtitleSegment } from "../src/shared/editor-domain";
import { resolveFfmpegPath } from "../src/main/ffmpeg";
import { findTimelineAudibleRanges, mapAudibleRanges, parseSilenceDetectOutput } from "../src/main/timeline-silence";
import { applyAgentEdit, saveEditorDocument } from "../src/main/editor-document-store";
import type { ProjectFile } from "../src/shared/types";

const exec = promisify(execFile);

function words(...items: Array<[string, number, number]>): SubtitleSegment {
  return {
    id: `s-${items[0][1]}`,
    start: items[0][1],
    end: items.at(-1)![2],
    text: items.map(([text]) => text).join(" "),
    words: items.map(([text, start, end]) => ({ text, start, end }))
  };
}

function stateWith(partial: Partial<EditorStateSnapshot>): EditorStateSnapshot {
  return { ...createDefaultEditorState(), ...partial };
}

describe("pause detection", () => {
  it("cuts silences longer than the minimum, keeping padding next to speech", () => {
    const pauses = findPauseCandidates(
      [{ start: 0.5, end: 3 }, { start: 3.6, end: 6 }, { start: 8.4, end: 10 }],
      12,
      { minDuration: 1, padding: 0.2 }
    );
    expect(pauses.map(({ start, end }) => [start, end])).toEqual([
      // Leading silence is cut right to the start, trailing to the end.
      [6.2, 8.2],
      [10.2, 12]
    ]);
    expect(pauses[0].label).toBe("Pause · 2.4 s");
  });

  it("cuts a leading silence from zero", () => {
    expect(findPauseCandidates([{ start: 1.5, end: 4 }], 4, { minDuration: 1, padding: 0.15 })
      .map(({ start, end }) => [start, end])).toEqual([[0, 1.35]]);
  });
});

describe("filler words", () => {
  const transcript = [
    words(["So,", 0, 0.3], ["um,", 0.5, 0.8], ["today", 1.1, 1.4], ["I’ll", 1.45, 1.6], ["show", 1.65, 1.9]),
    words(["it", 3, 3.1], ["looks", 3.15, 3.4], ["like", 3.45, 3.6], ["this,", 3.65, 3.9], ["like,", 4.2, 4.4], ["you", 4.6, 4.7], ["know?", 4.75, 5])
  ];

  it("finds um and uh, and only comma-separated like, so and you know", () => {
    const found = findFillerCandidates(transcript);
    expect(found.map((candidate) => [candidate.word, candidate.label, candidate.suggested])).toEqual([
      ["so", "so", true],
      ["um", "um", true],
      ["like", "like", false],
      ["like", "like", true],
      ["you-know", "you know", true]
    ]);
    expect(found[2].note).toBe("kept, it’s part of the sentence");
    expect(countFillerWords(found)).toEqual({ um: 1, uh: 0, like: 2, "you-know": 1, so: 1 });
  });

  it("never cuts into the neighbouring words", () => {
    const um = findFillerCandidates(transcript, ["um"])[0];
    expect(um.start).toBeGreaterThan(0.3);
    expect(um.end).toBeLessThan(1.1);
    expect(um.end).toBeGreaterThan(0.8);
  });
});

describe("clean up cuts", () => {
  const segments = [
    { id: "p:screen:segment-1", itemId: "p:screen", track: "video" as const, lane: 0, start: 0, end: 10, sourceStart: 0 },
    { id: "p:audio:segment-1", itemId: "p:audio", track: "audio" as const, lane: 0, start: 0, end: 10, sourceStart: 0 },
    { id: "music:segment-1", itemId: "music", track: "audio" as const, lane: 1, start: 0, end: 10, sourceStart: 0 }
  ];

  it("ripples video and mic together while music plays straight through", () => {
    const state = stateWith({
      timelineSegments: segments,
      backgroundAudioIds: ["music"],
      subtitles: [{ id: "a", start: 6, end: 7, text: "later" }],
      trimRange: { start: 0, end: 10 }
    });
    const result = applyCleanupCuts(state, cleanupCutRanges([
      { start: 2, end: 3 }, { start: 5, end: 5.5 }
    ].map((range, index) => ({ ...range, id: String(index), kind: "pause" as const, label: "", suggested: true }))));
    const video = result.state.timelineSegments.filter((segment) => segment.itemId === "p:screen");
    expect(video.map(({ start, end, sourceStart }) => [start, end, sourceStart])).toEqual([
      [0, 2, 0], [2, 4, 3], [4, 8.5, 5.5]
    ]);
    const mic = result.state.timelineSegments.filter((segment) => segment.itemId === "p:audio");
    expect(mic.map(({ start, end }) => [start, end])).toEqual([[0, 2], [2, 4], [4, 8.5]]);
    const music = result.state.timelineSegments.filter((segment) => segment.itemId === "music");
    expect(music.map(({ start, end, sourceStart }) => [start, end, sourceStart])).toEqual([[0, 8.5, 0]]);
    expect(result.state.subtitles[0]).toMatchObject({ start: 4.5, end: 5.5 });
    expect(result.duration).toBe(8.5);
  });

  it("remove_pauses needs the measured sound and must come first", () => {
    const state = stateWith({ timelineSegments: segments.slice(0, 2) });
    expect(() => applyEditorOperations(state, [{ type: "remove_pauses", minDuration: 1 }])).toThrow(/audio/);
    const audibleRanges = [{ start: 0, end: 2 }, { start: 4, end: 10 }];
    const result = applyEditorOperations(state, [{ type: "remove_pauses", minDuration: 1, padding: 0.25 }], { audibleRanges });
    expect(result.duration).toBe(8.5);
    expect(() => applyEditorOperations(state, [
      { type: "split_clip", segmentId: "p:screen:segment-1", at: 5 },
      { type: "remove_pauses", minDuration: 1 }
    ], { audibleRanges })).toThrow(/before any other edit/);
  });

  it("remove_filler_words cuts only the requested kinds", () => {
    const state = stateWith({
      timelineSegments: segments.slice(0, 2),
      subtitles: [words(["Hello", 0.5, 0.9], ["um", 1.2, 1.5], ["there", 2, 2.4])]
    });
    const result = applyEditorOperations(state, [{ type: "remove_filler_words", words: ["um"] }]);
    expect(result.duration).toBeLessThan(10);
    expect(result.state.subtitles[0].words?.map((word) => word.text)).toEqual(["Hello", "there"]);
    expect(() => applyEditorOperations(stateWith({ timelineSegments: segments.slice(0, 2) }), [
      { type: "remove_filler_words", words: ["um"] }
    ])).toThrow(/word timings/);
  });
});

describe("timeline sound", () => {
  it("parses silencedetect output, keeping a silence that runs to the end", () => {
    expect(parseSilenceDetectOutput(
      "[silencedetect @ 0x1] silence_start: 1.5\n[silencedetect @ 0x1] silence_end: 3.25 | silence_duration: 1.75\n" +
      "[silencedetect @ 0x1] silence_start: 8"
    )).toEqual([{ start: 1.5, end: 3.25 }, { start: 8, end: Number.POSITIVE_INFINITY }]);
  });

  it("maps a file's silences through a trimmed, moved clip", () => {
    expect(mapAudibleRanges({ start: 10, end: 14, sourceStart: 2 }, [{ start: 3, end: 4 }, { start: 5.5, end: Infinity }]))
      .toEqual([{ start: 10, end: 11 }, { start: 12, end: 13.5 }]);
  });

  it("measures real audio with FFmpeg", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-cleanup-"));
    try {
      // 1 s tone, 2 s silence, 1 s tone.
      await fs.mkdir(path.join(root, "media"));
      const tone = path.join(root, "media", "mic.wav");
      await exec(resolveFfmpegPath(), [
        "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=2",
        "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
        "-filter_complex", "[0:a]aresample=48000,aformat=channel_layouts=mono[a];[2:a]aresample=48000,aformat=channel_layouts=mono[c];[a][1:a][c]concat=n=3:v=0:a=1[out]",
        "-map", "[out]", tone
      ]);
      const project = { id: "p", tracks: { micWav: { path: "media/mic.wav" } } } as unknown as ProjectFile;
      const found = await findTimelineAudibleRanges({
        rootPath: root,
        project,
        document: {
          imports: [],
          state: {
            timelineSegments: [{ id: "p:audio:segment-1", itemId: "p:audio", track: "audio", lane: 0, start: 0, end: 4, sourceStart: 0 }],
            audioLevels: {},
            backgroundAudioIds: []
          }
        }
      });
      expect(found.duration).toBe(4);
      expect(found.audible).toHaveLength(2);
      expect(found.audible[0].end).toBeCloseTo(1, 1);
      expect(found.audible[1].start).toBeCloseTo(3, 1);
      const pauses = findPauseCandidates(found.audible, found.duration, { minDuration: 1, padding: 0.1 });
      expect(pauses).toHaveLength(1);
      expect(pauses[0].start).toBeCloseTo(1.1, 1);
      expect(pauses[0].end).toBeCloseTo(2.9, 1);

      // The AI path measures the saved project itself.
      const id = "11111111-2222-4333-8444-555555555555";
      const stamp = "2026-12-11T09:00:00.000Z";
      await fs.writeFile(path.join(root, "project.json"), JSON.stringify({
        schemaVersion: 1, appVersion: "1.0.7", id, name: "Pauses", createdAt: stamp, updatedAt: stamp, status: "complete",
        source: { id: "screen:0", name: "Screen 1", kind: "screen" },
        devices: { microphone: { enabled: true, deviceId: null, label: null }, camera: { enabled: false, deviceId: null, label: null } },
        tracks: { micWav: { path: "media/mic.wav", mimeType: "audio/wav", bytesWritten: 1, createdAt: stamp, updatedAt: stamp } },
        durationMs: 4000, startedAt: stamp, stoppedAt: stamp, error: null
      }));
      const saved = await saveEditorDocument({
        rootPath: root,
        baseRevision: 0,
        state: stateWith({
          timelineSegments: [{ id: `${id}:audio:segment-1`, itemId: `${id}:audio`, track: "audio", lane: 0, start: 0, end: 4, sourceStart: 0 }],
          trimRange: { start: 0, end: 4 }
        }),
        imports: [],
        source: "editor"
      });
      const applied = await applyAgentEdit({
        rootPath: root,
        baseRevision: saved.revision,
        summary: "Cut pauses",
        operations: [{ type: "remove_pauses", minDuration: 1, padding: 0.1 }]
      });
      expect(applied.edit.duration).toBeCloseTo(2.2, 1);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
