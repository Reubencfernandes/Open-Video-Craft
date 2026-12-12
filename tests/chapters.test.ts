import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyEditorOperations,
  checkYouTubeChapters,
  createChapterMetadata,
  createDefaultEditorState,
  formatChapterList,
  getChapters,
  validateEditorStateSnapshot
} from "../src/shared/editor-domain";
import type { EditorStateSnapshot, TimelineMarker } from "../src/shared/editor-domain";
import { exportTimelineComposition, resolveFfmpegPath } from "../src/main/ffmpeg";
import { retimeChaptersForSpeed } from "../src/main/composition-export";

const exec = promisify(execFile);

const marker = (time: number, title: string, chapter = true): TimelineMarker => ({ id: `m-${time}`, time, title, chapter });

describe("chapter rules", () => {
  it("builds chapters from chapter markers only, each running to the next", () => {
    const chapters = getChapters([marker(52, "Copy it to CI"), marker(0, "Intro"), marker(91, "Fix", false), marker(18, "Create a key")], 168);
    expect(chapters).toEqual([
      { start: 0, end: 18, title: "Intro" },
      { start: 18, end: 52, title: "Create a key" },
      { start: 52, end: 168, title: "Copy it to CI" }
    ]);
    expect(formatChapterList(chapters)).toBe("0:00 Intro\n0:18 Create a key\n0:52 Copy it to CI");
  });

  it("checks YouTube's rules", () => {
    expect(checkYouTubeChapters(getChapters([marker(0, "A"), marker(20, "B")], 60)).message)
      .toBe("YouTube needs at least 3 chapters. Turn on 1 more.");
    expect(checkYouTubeChapters(getChapters([marker(5, "A"), marker(20, "B"), marker(40, "C")], 60)).ok).toBe(false);
    expect(checkYouTubeChapters(getChapters([marker(0, "A"), marker(20, "Short"), marker(25, "C")], 60)).message)
      .toBe("“Short” is only 5 s long. YouTube needs 10 s or more per chapter.");
    expect(checkYouTubeChapters(getChapters([marker(0.3, "A"), marker(20, "B"), marker(40, "C")], 60))).toEqual({
      ok: true,
      message: "Ready for YouTube: 3 chapters, first at 0:00, all 10 s or longer."
    });
  });

  it("writes escaped FFMETADATA chapter blocks", () => {
    expect(createChapterMetadata([{ start: 0, end: 1.5, title: "A=B; #1" }])).toBe(
      ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1500\ntitle=A\\=B\\; \\#1\n"
    );
  });

  it("retimes chapters for the export range and speed-ups", () => {
    expect(retimeChaptersForSpeed(
      [{ start: 0, end: 10, title: "A" }, { start: 10, end: 30, title: "B" }],
      [{ start: 10, end: 20, rate: 2 }],
      5,
      30
    )).toEqual([{ start: 0, end: 5, title: "A" }, { start: 5, end: 20, title: "B" }]);
  });
});

describe("marker operations", () => {
  const base = (): EditorStateSnapshot => ({
    ...createDefaultEditorState(),
    timelineSegments: [{ id: "s:segment-1", itemId: "s", track: "video", lane: 0, start: 0, end: 60, sourceStart: 0 }],
    trimRange: { start: 0, end: 60 }
  });

  it("adds, updates and removes markers", () => {
    let state = applyEditorOperations(base(), [{ type: "set_marker", marker: marker(12, "Hello", false) }]).state;
    expect(state.markers).toEqual([marker(12, "Hello", false)]);
    state = applyEditorOperations(state, [{ type: "set_marker", marker: { ...marker(12, "Renamed"), id: "m-12" } }]).state;
    expect(state.markers?.[0]).toMatchObject({ title: "Renamed", chapter: true });
    expect(validateEditorStateSnapshot(state)).toBe(true);
    state = applyEditorOperations(state, [{ type: "remove_marker", id: "m-12" }]).state;
    expect(state.markers).toEqual([]);
  });

  it("set_chapters enforces YouTube's rules and keeps old chapters as markers", () => {
    const withMarker = applyEditorOperations(base(), [{ type: "set_marker", marker: marker(30, "Old") }]).state;
    expect(() => applyEditorOperations(withMarker, [{ type: "set_chapters", chapters: [{ time: 0, title: "A" }, { time: 5, title: "B" }, { time: 30, title: "C" }] }]))
      .toThrow(/only 5 s long/);
    const result = applyEditorOperations(withMarker, [{
      type: "set_chapters",
      chapters: [{ time: 0, title: "Intro" }, { time: 20, title: "Middle" }, { time: 40, title: "End" }]
    }]).state;
    expect(getChapters(result.markers, 60).map((chapter) => chapter.title)).toEqual(["Intro", "Middle", "End"]);
    expect(result.markers?.find((item) => item.title === "Old")?.chapter).toBe(false);
  });

  it("moves markers with ripple cuts", () => {
    const state = { ...base(), markers: [marker(5, "Before"), marker(15, "Inside"), marker(30, "After")] };
    const result = applyEditorOperations(state, [{ type: "remove_ranges", ranges: [{ start: 10, end: 20 }], ripple: true }]);
    expect(result.state.markers?.map((item) => item.time)).toEqual([5, 10, 20]);
  });

  it("moves keyframes and framing points with ripple cuts", () => {
    const key = (time: number) => ({ target: "camera" as const, property: "x" as const, time, value: time, easing: "linear" as const });
    const state: EditorStateSnapshot = {
      ...base(),
      keyframes: [key(5), key(15), key(30)],
      canvas: { shape: "tall", layouts: { tall: { screen: "crop", x: 50, camera: "bubble", smoothing: 0.6, points: [{ time: 5, x: 20 }, { time: 15, x: 40 }, { time: 30, x: 60 }] } } }
    };
    const result = applyEditorOperations(state, [{ type: "remove_ranges", ranges: [{ start: 10, end: 20 }], ripple: true }]).state;
    expect(result.keyframes?.map((item) => item.time)).toEqual([5, 20]);
    expect(result.canvas?.layouts.tall?.points.map((point) => point.time)).toEqual([5, 20]);
    expect(validateEditorStateSnapshot(result)).toBe(true);
  });
});

describe("chapter export", () => {
  let directory: string;
  beforeEach(async () => { directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-chapters-")); });
  afterEach(async () => { await fs.rm(directory, { recursive: true, force: true }); });

  it("writes chapters into an MP4", async () => {
    const ffmpeg = resolveFfmpegPath();
    const clip = path.join(directory, "clip.mp4");
    const output = path.join(directory, "result.mp4");
    await exec(ffmpeg, ["-y", "-f", "lavfi", "-i", "color=c=red:s=320x180:r=30:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip]);
    await exportTimelineComposition({
      videoSegments: [{ path: clip, kind: "video", start: 0, end: 3, sourceStart: 0, volume: 1, hasAudio: false }],
      audioSegments: [],
      outputPath: output, format: "mp4", resolution: "720p", trimStart: 0, trimEnd: null,
      chapters: [{ start: 0, end: 1.5, title: "Intro" }, { start: 1.5, end: 3, title: "Wrap up" }]
    });
    const probe = await exec(ffmpeg, ["-i", output]).catch((error: { stderr?: string }) => error);
    const diagnostics = `${probe.stderr ?? ""}`;
    expect(diagnostics).toMatch(/Chapters:/);
    expect(diagnostics).toMatch(/Chapter #0:0: start 0\.000000, end 1\.500000/);
    expect(diagnostics).toMatch(/title\s*: Wrap up/);
  }, 60_000);
});
