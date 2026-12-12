import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportEditorProjectToPath } from "../src/main/composition-export";
import { resolveFfmpegPath } from "../src/main/ffmpeg";
import { getOverlayPictureSize, rasterizeOverlayShape } from "../src/main/overlay-filters";
import {
  applyEditorOperations,
  createClipPlacement,
  createDefaultEditorState,
  getActiveOverlayClips,
  getOverlayLanes,
  validateEditorStateSnapshot
} from "../src/shared/editor-domain";
import type { EditorStateSnapshot, TimelineSegment } from "../src/shared/editor-domain";
import type { EditorProjectStateFile, ProjectFile } from "../src/shared/types";

const exec = promisify(execFile);
const main: TimelineSegment = { id: "a", itemId: "p:screen", track: "video", lane: 0, start: 0, end: 3, sourceStart: 0 };
// The screen fills the frame (no background), so positions read straight off the picture.
const stateWith = (): EditorStateSnapshot => ({ ...createDefaultEditorState(), layoutMode: "bubble-fill", videoCornerStyle: "flat", timelineSegments: [main] });

describe("video tracks", () => {
  it("adds clips above Video 1 and keeps each track free of overlaps", () => {
    let state = applyEditorOperations(stateWith(), [
      { type: "move_clip_to_track", itemId: "imported:phone", track: 2, start: 0.5 }
    ]).state;
    const added = state.timelineSegments.find((segment) => segment.track === "overlay")!;
    expect(added).toMatchObject({ itemId: "imported:phone", lane: 0, start: 0.5, end: 5.5, pendingDuration: true });
    expect(added.placement).toEqual(createClipPlacement());
    expect(getOverlayLanes(state)).toEqual([0]);
    expect(validateEditorStateSnapshot(state)).toBe(true);

    expect(() => applyEditorOperations(state, [{ type: "move_clip_to_track", itemId: "imported:logo", track: 2, start: 1, end: 2 }]))
      .toThrow(/overlaps clip/);
    expect(() => applyEditorOperations(state, [{ type: "move_clip_to_track", itemId: "imported:logo", track: 4, start: 1, end: 2 }]))
      .toThrow(/Add Video 3 first/);
    state = applyEditorOperations(state, [
      { type: "add_video_track" },
      { type: "move_clip_to_track", itemId: "imported:logo", track: 3, start: 0, end: 3 },
      { type: "set_video_track", track: 2, hidden: true }
    ]).state;
    expect(getOverlayLanes(state)).toEqual([0, 1]);
    expect(getActiveOverlayClips(state.timelineSegments, state.videoTracks, 1).map((clip) => clip.itemId)).toEqual(["imported:logo"]);

    // Back down to Video 1 it loses its placement; Video 1 has no room at 0.5 s.
    expect(() => applyEditorOperations(state, [{ type: "move_clip_to_track", segmentId: added.id, track: 1 }])).toThrow(/overlaps clip "a" on Video 1/);
    const moved = applyEditorOperations(state, [{ type: "move_clip_to_track", segmentId: added.id, track: 1, start: 3 }]).state;
    expect(moved.timelineSegments.find((segment) => segment.id === added.id)).toMatchObject({ track: "video", lane: 0, start: 3, end: 8 });
    expect(moved.timelineSegments.find((segment) => segment.id === added.id)?.placement).toBeUndefined();
  });

  it("places a clip by corner, size and shape", () => {
    let state = applyEditorOperations(stateWith(), [{ type: "move_clip_to_track", itemId: "imported:phone", track: 2, start: 0, end: 3 }]).state;
    const id = state.timelineSegments.find((segment) => segment.track === "overlay")!.id;
    const place = (change: Record<string, unknown>) => {
      state = applyEditorOperations(state, [{ type: "set_clip_placement", segmentId: id, ...change } as never]).state;
      return state.timelineSegments.find((segment) => segment.id === id)!.placement!;
    };
    expect(place({ corner: "top-right", size: "small" })).toMatchObject({ x: 86, y: 16.33, width: 22, height: 22 });
    // A circle is square on screen: as tall as it is wide in pixels.
    const circle = place({ shape: "circle" });
    expect(circle.height).toBeCloseTo(22 * 16 / 9, 1);
    expect(place({ corner: "bottom-right", size: "medium" })).toMatchObject({ x: 81, width: 32 });
    expect(place({ border: true, entrance: "slide" })).toMatchObject({ border: true, entrance: "slide" });
    expect(() => applyEditorOperations(state, [{ type: "set_clip_placement", segmentId: "a", corner: "top-left" }])).toThrow(/on Video 1/);
    // An agent can only put videos and pictures it knows on a video track.
    expect(() => applyEditorOperations(state, [{ type: "move_clip_to_track", itemId: "imported:song", track: 2, start: 10, end: 12 }],
      { videoItemIds: new Set(["imported:phone"]) })).toThrow(/not a video or picture/);
  });

  it("draws soft shapes and fits contained pictures", () => {
    const circle = rasterizeOverlayShape(20, 20, "circle", 0);
    expect(circle[3]).toBe(0);
    expect(circle[(10 * 20 + 10) * 4 + 3]).toBe(255);
    const rounded = rasterizeOverlayShape(40, 20, "rounded", 6);
    expect(rounded[3]).toBe(0);
    expect(rounded[(10 * 40 + 1) * 4 + 3]).toBe(255);
    expect(getOverlayPictureSize({ ...createClipPlacement("image"), width: 40, height: 40 }, 1, 1280, 720))
      .toEqual({ box: [512, 288], picture: [288, 288] });
  });
});

describe("an export with several video tracks", () => {
  let directory = "";
  let root = "";
  const project = { id: "p", tracks: { screen: { path: "media/screen.mp4" } } } as unknown as ProjectFile;
  const colourAt = async (file: string, time: number, x: number, y: number) => {
    const { stdout } = await exec(resolveFfmpegPath(), [
      "-v", "error", "-ss", String(time), "-i", path.join(directory, file), "-frames:v", "1",
      "-vf", `crop=8:8:${x}:${y},scale=1:1:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"
    ], { encoding: "buffer" });
    return [...stdout];
  };

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-tracks-test-"));
    root = path.join(directory, "project");
    await fs.mkdir(path.join(root, "media"), { recursive: true });
    await exec(resolveFfmpegPath(), ["-y", "-f", "lavfi", "-i", "color=c=red:s=640x360:r=30:d=3", "-pix_fmt", "yuv420p", path.join(root, "media", "screen.mp4")]);
    await exec(resolveFfmpegPath(), ["-y", "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=30:d=3", "-pix_fmt", "yuv420p", path.join(root, "media", "phone.mp4")]);
  }, 60_000);

  afterAll(async () => {
    if (directory) await fs.rm(directory, { recursive: true, force: true });
  });

  it("draws Video 2 in its box with a border, only while its clip runs", async () => {
    const state = applyEditorOperations(stateWith(), [{ type: "move_clip_to_track", itemId: "imported:phone", track: 2, start: 1, end: 3 }]).state;
    const id = state.timelineSegments.find((segment) => segment.track === "overlay")!.id;
    const placed = applyEditorOperations(state, [{ type: "set_clip_placement", segmentId: id, corner: "top-left", size: "large", border: true, shape: "rounded" }]).state;
    await exportEditorProjectToPath({
      rootPath: root, project, outputPath: path.join(directory, "tracks.mp4"), format: "mp4", resolution: "720p",
      subtitleMode: "none", chapters: false,
      document: { imports: [{ id: "imported:phone", relativePath: "media/phone.mp4", kind: "video" }], state: placed } as unknown as EditorProjectStateFile
    });
    // Large in the top-left: 45 % wide, 3 % from the left edge, so its centre is near x 31 %, y 28 %.
    const before = await colourAt("tracks.mp4", 0.5, 390, 200);
    const inside = await colourAt("tracks.mp4", 2, 390, 200);
    const outside = await colourAt("tracks.mp4", 2, 1100, 600);
    expect(before[0]).toBeGreaterThan(200);
    expect(inside[2]).toBeGreaterThan(200);
    expect(inside[0]).toBeLessThan(60);
    expect(outside[0]).toBeGreaterThan(200);
    // The white border sits just outside the box's left edge (3 % of 1280 = 38 px).
    const edge = await colourAt("tracks.mp4", 2, 33, 200);
    expect(Math.min(...edge)).toBeGreaterThan(170);
  }, 180_000);
});
