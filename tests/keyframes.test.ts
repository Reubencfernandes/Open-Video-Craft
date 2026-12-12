import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportEditorProjectToPath } from "../src/main/composition-export";
import { resolveFfmpegPath } from "../src/main/ffmpeg";
import { createKeyframeExpression, retimeKeyframeTrack } from "../src/main/keyframe-expression";
import { AnimatePanel, type AnimatePanelProps } from "../src/renderer/editor/panels/AnimatePanel";
import { animateCameraFrame } from "../src/renderer/editor/useKeyframeEditing";
import {
  animateTextOverlay,
  applyEditorOperations,
  applyKeyframeEasing,
  createDefaultEditorState,
  createReadyMove,
  getKeyframeTrack,
  getKeyframeValue,
  validateEditorStateSnapshot
} from "../src/shared/editor-domain";
import type { EditorStateSnapshot, Keyframe, TextOverlay, TimelineSegment } from "../src/shared/editor-domain";
import type { EditorProjectStateFile, ProjectFile } from "../src/shared/types";

const exec = promisify(execFile);
const segments: TimelineSegment[] = [{ id: "a", itemId: "p:screen", track: "video", lane: 0, start: 0, end: 3, sourceStart: 0 }];
const title: TextOverlay = {
  id: "title", start: 0, end: 3, text: "MMMM", x: 50, y: 50, size: 160, color: "#ffffff", weight: 800, animation: "none"
};
// The screen fills the frame (no background), so the text is measured against plain black.
const stateWith = (): EditorStateSnapshot => ({
  ...createDefaultEditorState(), layoutMode: "bubble-fill", videoCornerStyle: "flat", timelineSegments: segments, textOverlays: [title]
});
const key = (property: Keyframe["property"], time: number, value: number, easing: Keyframe["easing"] = "linear"): Keyframe =>
  ({ target: "text:title", property, time, value, easing });

/** Runs an FFmpeg expression in JavaScript, to compare it with the preview's maths. */
function evaluate(expression: string, t: number): number {
  const run = new Function("t", "if_", "lt", "clip", "pow", `return ${expression.replace(/\bif\(/g, "if_(")};`);
  return run(t, (c: number, a: number, b: number) => (c ? a : b), (a: number, b: number) => (a < b ? 1 : 0),
    (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)), Math.pow) as number;
}

describe("keyframe curves", () => {
  it("eases between keyframes and holds outside them", () => {
    expect(applyKeyframeEasing("linear", 0.25)).toBe(0.25);
    expect(applyKeyframeEasing("smooth", 0.5)).toBe(0.5);
    expect(applyKeyframeEasing("smooth", 0.25)).toBeLessThan(0.25);
    expect(Math.max(...[0.6, 0.7, 0.8, 0.9].map((p) => applyKeyframeEasing("overshoot", p)))).toBeGreaterThan(1.05);
    expect(applyKeyframeEasing("overshoot", 1)).toBeCloseTo(1, 6);
    expect(applyKeyframeEasing("hold", 0.99)).toBe(0);

    const track = [key("x", 1, 20), key("x", 3, 80, "smooth")];
    expect(getKeyframeValue(track, 0)).toBe(20);
    expect(getKeyframeValue(track, 2)).toBe(50);
    expect(getKeyframeValue(track, 9)).toBe(80);
    expect(getKeyframeValue([], 1)).toBeNull();
  });

  it("builds the same curve for FFmpeg as the preview draws", () => {
    const track = [key("x", 0.5, 10, "smooth"), key("x", 1.5, 90, "overshoot"), key("x", 2, 40, "hold"), key("x", 3, 70)];
    const expression = createKeyframeExpression(track);
    for (const t of [0, 0.5, 0.8, 1.2, 1.5, 1.7, 1.99, 2.4, 3, 4]) {
      expect(evaluate(expression, t)).toBeCloseTo(getKeyframeValue(track, t)!, 3);
    }
    expect(createKeyframeExpression([key("x", 1, 33)])).toBe("33");
  });

  it("moves a track onto the export clock, cutting at the trim", () => {
    const track = [key("x", 0, 0), key("x", 4, 100)];
    const retimed = retimeKeyframeTrack(track, 1, 3, (time) => (time - 1) / 2);
    expect(retimed.map((point) => [point.time, point.value])).toEqual([[0, 25], [1, 75]]);
  });
});

describe("keyframe operations", () => {
  it("adds, replaces and removes keyframes, and validates them", () => {
    let state = applyEditorOperations(stateWith(), [{
      type: "set_keyframes", target: "text:title",
      keyframes: [{ property: "x", time: 0, value: 20 }, { property: "x", time: 2, value: 80, easing: "overshoot" }]
    }]).state;
    expect(getKeyframeTrack(state.keyframes, "text:title", "x").map((item) => [item.time, item.value, item.easing]))
      .toEqual([[0, 20, "smooth"], [2, 80, "overshoot"]]);
    expect(validateEditorStateSnapshot(state)).toBe(true);

    state = applyEditorOperations(state, [{ type: "set_keyframes", target: "text:title", keyframes: [{ property: "x", time: 2, value: 60 }] }]).state;
    expect(getKeyframeTrack(state.keyframes, "text:title", "x").map((item) => item.value)).toEqual([20, 60]);
    state = applyEditorOperations(state, [{ type: "set_keyframes", target: "text:title", replace: true, keyframes: [{ property: "x", time: 1, value: 50 }] }]).state;
    expect(getKeyframeTrack(state.keyframes, "text:title", "x").map((item) => item.time)).toEqual([1]);

    const removed = applyEditorOperations(state, [{ type: "remove_keyframes", target: "text:title", times: [5] }]);
    expect(removed.warnings[0]).toMatch(/No keyframes matched/);
    expect(applyEditorOperations(state, [{ type: "remove_text_overlay", id: "title" }]).state.keyframes).toEqual([]);

    expect(() => applyEditorOperations(state, [{ type: "set_keyframes", target: "text:nope", keyframes: [{ property: "x", time: 0, value: 1 }] }]))
      .toThrow(/no text overlay nope/);
    expect(() => applyEditorOperations(state, [{ type: "set_keyframes", target: "camera", keyframes: [{ property: "opacity", time: 0, value: 2 }] }]))
      .toThrow(/between 0 and 1/);
    expect(validateEditorStateSnapshot({ ...state, keyframes: [{ ...key("scale", 0, 9) }] })).toBe(false);
  });

  it("turns ready-made moves into ordinary keyframes", () => {
    const slide = createReadyMove("slide-in", 2, { x: 50, y: 50, scale: 1, opacity: 1 });
    expect(slide.filter((item) => item.property === "x").map((item) => [item.time, item.value])).toEqual([[2, 20], [2.6, 50]]);
    const shake = createReadyMove("shake", 0, { x: 50, y: 50, scale: 1, opacity: 1 });
    expect(shake.length).toBe(8);
    expect(shake.at(-1)?.value).toBe(50);
  });

  it("animates text and the camera in the preview", () => {
    const keyframes = [key("x", 0, 20), key("x", 2, 80), key("scale", 0, 2), key("opacity", 0, 0.5)];
    const moved = animateTextOverlay({ ...title, opacity: 80 }, keyframes, 1);
    expect([moved.x, moved.size, moved.opacity]).toEqual([50, 320, 40]);
    const camera: Keyframe[] = [{ target: "camera", property: "x", time: 0, value: 50, easing: "linear" }, { target: "camera", property: "scale", time: 0, value: 2, easing: "linear" }];
    const frame = animateCameraFrame({ x: 70, y: 60, size: 20 }, camera, 0);
    expect(frame.size).toBe(40);
    expect(frame.x).toBe(30);
    // The centre's height stays put: 60 + 20 × 16/9 / 2.
    expect(frame.y + frame.size * 16 / 9 / 2).toBeCloseTo(60 + 20 * 16 / 9 / 2, 6);
  });
});

describe("the Animate panel", () => {
  const props = (patch: Partial<AnimatePanelProps> = {}): AnimatePanelProps => ({
    targets: [{ id: "camera", label: "Camera" }, { id: "text:title", label: "MMMM" }],
    target: "text:title",
    playhead: 1.5,
    values: { x: 40, y: 50, scale: 1.2, opacity: 1 },
    keyedHere: new Set(["x"]),
    keyframeCount: 3,
    easing: "smooth",
    error: null,
    onTarget: () => undefined,
    onValue: () => undefined,
    onToggleKey: () => undefined,
    onEasing: () => undefined,
    onMove: () => undefined,
    onClear: () => undefined,
    ...patch
  });

  it("shows the values at the playhead with a diamond per property", () => {
    const html = renderToStaticMarkup(createElement(AnimatePanel, props()));
    expect(html).toContain("At the playhead");
    expect(html).toMatch(/aria-pressed="true"[^>]*data-animate-key="x"/);
    expect(html).toMatch(/aria-pressed="false"[^>]*data-animate-key="y"/);
    expect(html).toContain("120%");
    expect(html).toContain("3 keyframes");
    expect(html).toContain("Slow push-in");
    expect(html).not.toContain("in bubble layouts");
    expect(renderToStaticMarkup(createElement(AnimatePanel, props({ target: "camera" })))).toContain("Position and size move the camera in bubble layouts");
    expect(renderToStaticMarkup(createElement(AnimatePanel, props({ targets: [], target: null, values: null })))).toContain("Nothing to animate yet.");
  });
});

describe("an animated export", () => {
  let directory = "";
  let root = "";
  const project = { id: "p", tracks: { screen: { path: "media/screen.mp4" } } } as unknown as ProjectFile;
  // Two area steps: one jump to 1×1 samples a few pixels instead of averaging.
  const halves = async (file: string, time: number) => {
    const half = async (x: string) => {
      const { stdout } = await exec(resolveFfmpegPath(), [
        "-v", "error", "-ss", String(time), "-i", path.join(directory, file), "-frames:v", "1",
        "-vf", `crop=iw/2:ih:${x}:0,scale=8:8:flags=area,scale=1:1:flags=area`, "-f", "rawvideo", "-pix_fmt", "gray", "-"
      ], { encoding: "buffer" });
      return stdout[0];
    };
    return { left: await half("0"), right: await half("iw/2") };
  };

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-keyframes-test-"));
    root = path.join(directory, "project");
    await fs.mkdir(path.join(root, "media"), { recursive: true });
    await exec(resolveFfmpegPath(), ["-y", "-f", "lavfi", "-i", "color=c=black:s=640x360:r=30:d=3", "-pix_fmt", "yuv420p", path.join(root, "media", "screen.mp4")]);
  }, 60_000);

  afterAll(async () => {
    if (directory) await fs.rm(directory, { recursive: true, force: true });
  });

  it("moves and fades text the way its keyframes say", async () => {
    const state = applyEditorOperations(stateWith(), [{
      type: "set_keyframes", target: "text:title",
      keyframes: [
        { property: "x", time: 0, value: 25, easing: "linear" },
        { property: "x", time: 1.5, value: 75, easing: "linear" },
        { property: "opacity", time: 2, value: 1, easing: "linear" },
        { property: "opacity", time: 2.4, value: 0 }
      ]
    }]).state;
    await exportEditorProjectToPath({
      rootPath: root, project, outputPath: path.join(directory, "moving.mp4"), format: "mp4", resolution: "720p",
      subtitleMode: "none", chapters: false, document: { imports: [], state } as unknown as EditorProjectStateFile
    });
    const early = await halves("moving.mp4", 0.1);
    const late = await halves("moving.mp4", 1.8);
    const gone = await halves("moving.mp4", 2.7);
    expect(early.left).toBeGreaterThan(early.right + 5);
    expect(late.right).toBeGreaterThan(late.left + 5);
    expect(gone.left + gone.right).toBeLessThan(4);
  }, 180_000);
});
