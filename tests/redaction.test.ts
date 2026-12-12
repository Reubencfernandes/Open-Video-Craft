import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyEditorOperations, createDefaultEditorState, getRedactionBoxAt, validateEditorStateSnapshot } from "../src/shared/editor-domain";
import { resizeBox } from "../src/renderer/editor/RedactionLayer";
import { shiftRange } from "../src/renderer/editor/TimelineHideLane";
import type { EditorStateSnapshot, Redaction } from "../src/shared/editor-domain";
import { createTrackExpression, exportTimelineComposition, placeRedaction, resolveFfmpegPath } from "../src/main/ffmpeg";
import {
  checkRedactionEdges,
  readGrayFrames,
  simplifyTrack,
  toPixelBox,
  trackRedaction,
  trackTemplate
} from "../src/main/redaction-tracking";
import type { RedactionSourceInput } from "../src/main/redaction-tracking";
import type { ProjectFile } from "../src/shared/types";

const exec = promisify(execFile);

const area = (overrides: Partial<Redaction> = {}): Redaction => ({
  id: "keys", label: "API keys", start: 2, end: 6, x: 20, y: 40, width: 30, height: 10,
  style: "solid", strength: 60, follow: false, track: null, ...overrides
});

function project(): EditorStateSnapshot {
  return {
    ...createDefaultEditorState(),
    timelineSegments: [{ id: "s:segment-1", itemId: "s", track: "video", lane: 0, start: 0, end: 20, sourceStart: 0 }],
    trimRange: { start: 0, end: 20 }
  };
}

describe("hidden area operations", () => {
  it("adds, updates and removes areas", () => {
    const { track, ...redaction } = area();
    void track;
    let state = applyEditorOperations(project(), [{ type: "add_redaction", redaction }]).state;
    expect(state.redactions).toHaveLength(1);
    expect(validateEditorStateSnapshot(state)).toBe(true);
    expect(() => applyEditorOperations(state, [{ type: "add_redaction", redaction }])).toThrow(/already exists/);
    expect(() => applyEditorOperations(state, [{ type: "update_redaction", id: "keys", changes: { x: 80 } }])).toThrow(/inside the picture/);

    state = { ...state, redactions: [{ ...state.redactions![0], follow: true, track: [{ time: 2, x: 20, y: 40 }, { time: 6, x: 20, y: 10 }] }] };
    const restyled = applyEditorOperations(state, [{ type: "update_redaction", id: "keys", changes: { style: "blur" } }]).state;
    expect(restyled.redactions![0].track).toHaveLength(2);
    const moved = applyEditorOperations(state, [{ type: "update_redaction", id: "keys", changes: { y: 50 } }]);
    expect(moved.state.redactions![0].track).toBeNull();
    expect(moved.warnings.join(" ")).toMatch(/follow the area again/);

    state = applyEditorOperations(state, [{ type: "remove_redaction", id: "keys" }]).state;
    expect(state.redactions).toEqual([]);
  });

  it("moves with ripple cuts and drops areas a cut swallows", () => {
    const state = { ...project(), redactions: [area({ start: 8, end: 12 }), area({ id: "gone", start: 3, end: 4 })] };
    const cut = applyEditorOperations(state, [{ type: "remove_ranges", ranges: [{ start: 2.5, end: 5 }], ripple: true }]).state;
    expect(cut.redactions?.map((item) => [item.id, item.start, item.end])).toEqual([["keys", 5.5, 9.5]]);
  });
});

describe("hidden area geometry", () => {
  it("places percent boxes through letterboxing", () => {
    // A 4:3 picture in a 1920×1080 frame: 1440 wide, 240 px bars each side.
    const placed = placeRedaction({ ...area(), pictureAspect: 4 / 3 }, 1920, 1080);
    expect(placed).toMatchObject({ x: 240 + 288, y: 432, width: 432, height: 108 });
  });

  it("writes a piecewise-linear path that holds at both ends", () => {
    expect(createTrackExpression(null, "x", 120, 0)).toBe("120");
    expect(createTrackExpression([{ time: 2, x: 100, y: 0 }, { time: 4, x: 200, y: 0 }], "x", 0, 1))
      .toBe("if(lt(t,2),100,if(lt(t,4),100+50*(t-2),200))");
  });

  it("stays put on plain bars while something crosses the box", () => {
    const width = 320, height = 180;
    const frames = Array.from({ length: 12 }, (_, index) => {
      const frame = new Uint8Array(width * height);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) frame[y * width + x] = [40, 120, 200, 90][Math.floor(x / 40) % 4];
      }
      // A bright band sweeping down through the picture, like a moving line.
      const bandTop = index * 14;
      for (let y = bandTop; y < Math.min(height, bandTop + 10); y += 1) frame.fill(255, y * width, (y + 1) * width);
      return frame;
    });
    const box = toPixelBox({ x: 15, y: 70, width: 30, height: 10 }, { width, height });
    const points = trackTemplate({ width, height, fps: 8, frames }, box);
    expect(new Set(points.map((point) => `${point.x},${point.y}`))).toEqual(new Set([`${box.x},${box.y}`]));
  });

  it("finds a followed box between keyframes, and ignores the path when not following", () => {
    const followed = area({ follow: true, track: [{ time: 2, x: 20, y: 40 }, { time: 4, x: 20, y: 20 }] });
    expect(getRedactionBoxAt(followed, 1)).toEqual({ x: 20, y: 40 });
    expect(getRedactionBoxAt(followed, 3)).toEqual({ x: 20, y: 30 });
    expect(getRedactionBoxAt(followed, 9)).toEqual({ x: 20, y: 20 });
    expect(getRedactionBoxAt({ ...followed, follow: false }, 3)).toEqual({ x: 20, y: 40 });
  });

  it("keeps dragged boxes and time ranges inside their limits", () => {
    const box = { x: 80, y: 5, width: 15, height: 10 };
    expect(resizeBox(box, "move", 30, -20)).toEqual({ x: 85, y: 0, width: 15, height: 10 });
    expect(resizeBox(box, "nw", 20, 0)).toEqual({ x: 94, y: 5, width: 1, height: 10 });
    expect(resizeBox(box, "se", 10, 200)).toEqual({ x: 80, y: 5, width: 20, height: 95 });
    expect(shiftRange({ start: 2, end: 6 }, "move", 20, 12)).toEqual({ start: 8, end: 12 });
    expect(shiftRange({ start: 2, end: 6 }, "start", 10, 12)).toEqual({ start: 5.9, end: 6 });
    expect(shiftRange({ start: 2, end: 6 }, "end", -1, 12)).toEqual({ start: 2, end: 5 });
  });

  it("drops keyframes a straight line already gives", () => {
    const line = Array.from({ length: 11 }, (_, index) => ({ time: index, x: 10, y: 50 - index * 2 }));
    expect(simplifyTrack(line)).toEqual([line[0], line[10]]);
    const bend = [...line.slice(0, 6), ...Array.from({ length: 5 }, (_, index) => ({ time: 6 + index, x: 10, y: 40 }))];
    expect(simplifyTrack(bend).map((key) => key.time)).toEqual([0, 5, 10]);
  });
});

describe("following and checking areas on a real video", () => {
  let directory: string;
  let video: string;

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-hide-"));
    const ffmpeg = resolveFfmpegPath();
    const page = path.join(directory, "page.png");
    video = path.join(directory, "scroll.mp4");
    // A tall "page" of noise, still for 1 s, then scrolling up 30 px a second.
    await exec(ffmpeg, ["-y", "-f", "lavfi", "-i", "nullsrc=s=320x720,geq=lum='255*(sin(X*12.9898+Y*78.233)*43758.5453-floor(sin(X*12.9898+Y*78.233)*43758.5453))':cb=128:cr=128,gblur=sigma=2,eq=contrast=4", "-frames:v", "1", page]);
    await exec(ffmpeg, [
      "-y", "-loop", "1", "-i", page, "-t", "5", "-r", "30",
      "-vf", "crop=320:180:0:'max(0,(t-1)*30)',format=yuv420p", "-c:v", "libx264", "-crf", "12", video
    ]);
  }, 60_000);

  afterAll(async () => { await fs.rm(directory, { recursive: true, force: true }); });

  const input = (): RedactionSourceInput => ({
    rootPath: directory,
    project: { id: "p", tracks: {} } as unknown as ProjectFile,
    document: { imports: [], state: { timelineSegments: [{ id: "v:segment", itemId: "v", track: "video", lane: 0, start: 0, end: 5, sourceStart: 0 }] } },
    resolveUnsavedImport: (itemId) => itemId === "v" ? video : null
  });

  it("follows the box as the page scrolls", async () => {
    const frames = await readGrayFrames(video, 1, 2, 8, { width: 320, height: 180 });
    const points = trackTemplate(frames, toPixelBox({ x: 20, y: 60, width: 30, height: 12 }, frames));
    expect(points.every((point) => point.found)).toBe(true);
    // Two seconds at 30 px/s is 60 px up from y=108.
    expect(points.at(-1)!.y).toBeGreaterThanOrEqual(108 - 60 - 6);
    expect(points.at(-1)!.y).toBeLessThanOrEqual(108 - 60 + 6);

    const keys = await trackRedaction(input(), area({ start: 1, end: 3, x: 20, y: 60, width: 30, height: 12, follow: true }));
    expect(keys[0]).toMatchObject({ time: 1, x: 20, y: 60 });
    expect(keys.at(-1)!.y).toBeGreaterThan(60 - 33.3 - 4);
    expect(keys.at(-1)!.y).toBeLessThan(60 - 33.3 + 4);
    expect(keys.length).toBeLessThan(10);
  }, 60_000);

  it("warns when the hidden contents show before the area starts", async () => {
    const exposures = await checkRedactionEdges(input(), area({ start: 2, end: 2.6, x: 20, y: 30, width: 30, height: 12 }));
    const before = exposures.find((item) => item.edge === "before");
    expect(before?.seconds).toBeGreaterThanOrEqual(1.8);
    expect(before?.at).toBeLessThanOrEqual(0.2);
    expect(exposures.find((item) => item.edge === "after")?.seconds).toBeGreaterThan(1);
  }, 60_000);

  it("blurs, pixelates or fills the area in the export", async () => {
    const sample = async (style: Redaction["style"]) => {
      const output = path.join(directory, `${style}.mp4`);
      await exportTimelineComposition({
        videoSegments: [{ path: video, kind: "video", start: 0, end: 2, sourceStart: 0, volume: 1, hasAudio: false }],
        audioSegments: [],
        outputPath: output, format: "mp4", resolution: "720p", trimStart: 0, trimEnd: null,
        redactions: [{ start: 0, end: 2, x: 25, y: 25, width: 50, height: 50, style, strength: 80, pictureAspect: 16 / 9 }]
      });
      const { stdout } = await exec(resolveFfmpegPath(), [
        "-v", "error", "-ss", "0.5", "-i", output, "-frames:v", "1", "-vf", "crop=320:180:480:270,format=gray", "-f", "rawvideo", "-"
      ], { encoding: "buffer", maxBuffer: 1 << 24 });
      const values = [...stdout];
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
      const spread = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
      return { mean, spread };
    };
    const solid = await sample("solid");
    expect(solid.mean).toBeLessThan(25);
    const blur = await sample("blur");
    expect(blur.spread).toBeLessThan(25);
    const pixelate = await sample("pixelate");
    expect(pixelate.spread).toBeGreaterThan(blur.spread);
  }, 90_000);
});
