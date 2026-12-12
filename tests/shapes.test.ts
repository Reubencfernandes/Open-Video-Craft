import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyEditorOperations, createDefaultEditorState, getShapeEntrance, getStepNumbers, validateEditorStateSnapshot } from "../src/shared/editor-domain";
import type { EditorStateSnapshot, ShapeOverlay } from "../src/shared/editor-domain";
import { exportTimelineComposition, getShapeText, resolveFfmpegPath } from "../src/main/ffmpeg";
import { encodePng, perimeterPosition, rasterizeShape } from "../src/main/shape-raster";

const exec = promisify(execFile);

const shape = (overrides: Partial<ShapeOverlay> = {}): ShapeOverlay => ({
  id: "box", kind: "box", start: 1, end: 4, x: 25, y: 25, width: 50, height: 50,
  color: "#ff0000", lineWidth: 12, animation: "none", ...overrides
});

function project(): EditorStateSnapshot {
  return {
    ...createDefaultEditorState(),
    timelineSegments: [{ id: "s:segment-1", itemId: "s", track: "video", lane: 0, start: 0, end: 20, sourceStart: 0 }],
    trimRange: { start: 0, end: 20 }
  };
}

describe("shape operations", () => {
  it("adds, replaces and removes shapes, and checks they stay in the frame", () => {
    let state = applyEditorOperations(project(), [
      { type: "set_shape_overlay", shape: shape() },
      { type: "set_shape_overlay", shape: shape({ id: "arrow", kind: "arrow", x: 60, y: 50, width: -20, height: -30 }) }
    ]).state;
    expect(state.shapeOverlays).toHaveLength(2);
    expect(validateEditorStateSnapshot(state)).toBe(true);
    state = applyEditorOperations(state, [{ type: "set_shape_overlay", shape: shape({ color: "#00ff00" }) }]).state;
    expect(state.shapeOverlays?.find((item) => item.id === "box")?.color).toBe("#00ff00");
    expect(() => applyEditorOperations(state, [{ type: "set_shape_overlay", shape: shape({ width: -10 }) }])).toThrow(/inside the frame/);
    expect(() => applyEditorOperations(state, [{ type: "set_shape_overlay", shape: shape({ id: "a2", kind: "arrow", x: 90, width: 20 }) }])).toThrow(/inside the frame/);
    state = applyEditorOperations(state, [{ type: "remove_shape_overlay", id: "arrow" }]).state;
    expect(state.shapeOverlays?.map((item) => item.id)).toEqual(["box"]);
    expect(() => applyEditorOperations(state, [{ type: "remove_shape_overlay", id: "arrow" }])).toThrow(/Unknown shape/);
  });

  it("moves with ripple cuts", () => {
    const state = { ...project(), shapeOverlays: [shape({ start: 8, end: 10 })] };
    const cut = applyEditorOperations(state, [{ type: "remove_ranges", ranges: [{ start: 2, end: 5 }], ripple: true }]).state;
    expect(cut.shapeOverlays?.[0]).toMatchObject({ start: 5, end: 7 });
  });

  it("numbers steps in time order", () => {
    const steps = [shape({ id: "c", kind: "step", start: 9 }), shape({ id: "a", kind: "step", start: 2 }), shape({ id: "b", kind: "step", start: 5 })];
    expect([...getStepNumbers(steps)]).toEqual([["a", 1], ["b", 2], ["c", 3]]);
    expect([...getStepNumbers(steps.filter((item) => item.id !== "b"))]).toEqual([["a", 1], ["c", 2]]);
  });

  it("draws an arrow's shaft first and its head at the end", () => {
    const arrow = { kind: "arrow" as const, animation: "draw" as const };
    expect(getShapeEntrance(arrow, 0.5)).toMatchObject({ headOpacity: 0 });
    expect(getShapeEntrance(arrow, 1)).toMatchObject({ drawn: 1, headOpacity: 1 });
    expect(getShapeEntrance({ kind: "box", animation: "pop" }, 0)).toMatchObject({ opacity: 0, scale: 0.72 });
  });
});

describe("shape images", () => {
  it("writes PNGs FFmpeg reads back pixel for pixel", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-png-"));
    try {
      const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 10, 20, 30, 40]);
      await fs.writeFile(path.join(directory, "t.png"), encodePng(2, 2, rgba));
      const { stdout } = await exec(resolveFfmpegPath(), ["-v", "error", "-i", path.join(directory, "t.png"), "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { encoding: "buffer" });
      expect([...stdout]).toEqual([...rgba]);
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });

  it("draws a box outline, a dimmed spotlight and a half-drawn box", () => {
    const alphaAt = (image: ReturnType<typeof rasterizeShape>, x: number, y: number) =>
      image.rgba[((y - image.top) * image.width + (x - image.left)) * 4 + 3];
    const box = rasterizeShape(shape(), 400, 200, 1);
    expect(alphaAt(box, 100, 100)).toBe(255);
    expect(alphaAt(box, 200, 100)).toBe(0);
    const spotlight = rasterizeShape(shape({ kind: "spotlight", color: "#000000" }), 400, 200, 1);
    expect(alphaAt(spotlight, 200, 100)).toBe(0);
    expect(alphaAt(spotlight, 10, 10)).toBe(153);
    const half = rasterizeShape(shape({ animation: "draw" }), 400, 200, 0.5);
    // Clockwise from the top: the top edge is drawn, the bottom isn't yet.
    expect(alphaAt(half, 200, 50)).toBe(255);
    expect(alphaAt(half, 200, 150)).toBe(0);
    expect(perimeterPosition(300, 100, { x: 100, y: 50, width: 200, height: 100 }, 0)).toBeCloseTo(0.4167, 3);
  });

  it("puts the step number and callout words on the shape", () => {
    expect(getShapeText(shape({ kind: "step", stepNumber: 3, x: 40, y: 40, width: 3.375, height: 6 }), 1920, 1080))
      .toMatchObject({ text: "3", x: 41.6875, y: 43, color: "#ffffff", weight: 800, shadow: false });
    expect(getShapeText(shape({ kind: "callout", text: " Under 1% ", color: "#facc15" }), 1920, 1080))
      .toMatchObject({ text: "Under 1%", color: "#0f172a", wrap: false });
    expect(getShapeText(shape({ kind: "box" }), 1920, 1080)).toBeNull();
  });
});

describe("shapes in a real export", () => {
  let directory: string;
  let source: string;

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-shapes-test-"));
    source = path.join(directory, "grey.mp4");
    await exec(resolveFfmpegPath(), ["-y", "-f", "lavfi", "-i", "color=c=0x808080:s=1280x720:r=30", "-t", "3", "-pix_fmt", "yuv420p", source]);
  }, 60_000);

  afterAll(async () => { await fs.rm(directory, { recursive: true, force: true }); });

  it("draws shapes from their start, through the entrance, until their end", async () => {
    const output = path.join(directory, "shapes.mp4");
    await exportTimelineComposition({
      videoSegments: [{ path: source, kind: "video", start: 0, end: 3, sourceStart: 0, volume: 1, hasAudio: false }],
      audioSegments: [],
      outputPath: output, format: "mp4", resolution: "720p", trimStart: 0, trimEnd: null,
      shapes: [
        shape({ id: "box", start: 1, end: 2.5, x: 10, y: 10, width: 30, height: 40, color: "#ff0000", lineWidth: 16, animation: "draw" }),
        shape({ id: "spot", kind: "spotlight", start: 1, end: 2.5, x: 60, y: 10, width: 30, height: 40, color: "#000000", animation: "none" }),
        shape({ id: "step", kind: "step", start: 0.5, end: 2.5, x: 70, y: 70, width: 6.75, height: 12, color: "#2563eb", stepNumber: 1, animation: "pop" })
      ]
    });
    const pixel = async (time: number, x: number, y: number) => {
      const { stdout } = await exec(resolveFfmpegPath(), [
        "-v", "error", "-ss", String(time), "-i", output, "-frames:v", "1", "-vf", `format=rgb24,crop=1:1:${x}:${y}`, "-f", "rawvideo", "-"
      ], { encoding: "buffer" });
      return [...stdout];
    };
    // Top edge of the box (y = 72 at 720p), left of centre.
    const before = await pixel(0.8, 200, 72);
    expect(before[0] - before[1]).toBeLessThan(20);
    const drawn = await pixel(2, 200, 72);
    expect(drawn[0]).toBeGreaterThan(200);
    expect(drawn[1]).toBeLessThan(60);
    // The spotlight dims outside its box (the left side), not inside it.
    const outside = await pixel(2, 640, 600);
    const inside = await pixel(2, 960, 216);
    expect(outside[0]).toBeLessThan(80);
    expect(inside[0]).toBeGreaterThan(110);
    // The step is a blue disc with its number in white near the middle.
    const disc = await pixel(2, 918, 532);
    expect(disc[2]).toBeGreaterThan(150);
    expect(disc[0]).toBeLessThan(90);
    const after = await pixel(2.8, 200, 72);
    expect(after[0] - after[1]).toBeLessThan(20);
  }, 120_000);
});
