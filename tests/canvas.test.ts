import { execFile } from "node:child_process";
import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportEditorProjectToPath } from "../src/main/composition-export";
import { CanvasViewport } from "../src/renderer/editor/CanvasViewport";
import { CanvasShapeSection, type CanvasShapeSectionProps } from "../src/renderer/editor/panels/CanvasShapeSection";
import { defaultExportSettings, getExportShapes, loadExportSettings, shapeFileName, toggleExportShape } from "../src/renderer/editor/export-settings";
import { createFramingCrop, getCropContentDimensions, getOutputDimensions, resolveFfmpegPath } from "../src/main/ffmpeg";
import {
  applyEditorOperations,
  createCanvasLayout,
  createDefaultEditorState,
  getCanvasLayout,
  getFramingOffsetAt,
  getFramingWindow,
  interpolateFraming,
  planFollowFraming,
  validateEditorStateSnapshot
} from "../src/shared/editor-domain";
import type { EditorStateSnapshot, PointerRecording, TimelineSegment } from "../src/shared/editor-domain";
import type { EditorProjectStateFile, ProjectFile } from "../src/shared/types";

const exec = promisify(execFile);
const segments: TimelineSegment[] = [{ id: "a", itemId: "p:screen", track: "video", lane: 0, start: 0, end: 10, sourceStart: 0 }];
const stateWith = (): EditorStateSnapshot => ({ ...createDefaultEditorState(), timelineSegments: segments });

describe("canvas shapes", () => {
  it("knows each shape's window and output size", () => {
    expect(getFramingWindow("wide")).toBe(1);
    expect(getFramingWindow("tall")).toBeCloseTo(0.3164, 3);
    expect(getFramingWindow("square")).toBeCloseTo(0.5625, 4);
    expect(getFramingWindow("portrait")).toBeCloseTo(0.45, 4);
    expect(getOutputDimensions("1080p", "mp4", "portrait")).toEqual([1080, 1350]);
    expect(getOutputDimensions("1080p", "mp4", "tall")).toEqual([1080, 1920]);
    expect(getOutputDimensions("1080p", "gif", "portrait")).toEqual([384, 480]);
    expect(getCropContentDimensions([1080, 1920])).toEqual([1920, 1080]);
    expect(getCropContentDimensions([720, 900])).toEqual([1600, 900]);
  });

  it("holds at each point and glides into the next", () => {
    const points = [{ time: 0, value: 0 }, { time: 5, value: 1 }];
    expect(interpolateFraming(points, 1, 3)).toBe(0);
    expect(interpolateFraming(points, 1, 4)).toBe(0);
    expect(interpolateFraming(points, 1, 4.5)).toBeCloseTo(0.5);
    expect(interpolateFraming(points, 1, 5)).toBe(1);
    expect(interpolateFraming(points, 1, 9)).toBe(1);
    const layout = { ...createCanvasLayout(), screen: "crop" as const, x: 100 };
    // A crop centred at the right edge stops where the window touches it.
    expect(getFramingOffsetAt(layout, "tall", 2)).toBeCloseTo(1 - getFramingWindow("tall"));
    expect(getFramingOffsetAt({ ...layout, x: 50 }, "square", 2)).toBeCloseTo((1 - 0.5625) / 2);
  });

  it("follows the pointer only when it nears the edge or clicks away", () => {
    const window = getFramingWindow("tall");
    const points = planFollowFraming([
      { time: 0, x: 50, click: false },
      { time: 0.5, x: 55, click: false },
      { time: 2, x: 85, click: false },
      { time: 2.4, x: 20, click: true },
      { time: 3, x: 22, click: false }
    ], window, 0.6);
    expect(points).toEqual([{ time: 0, x: 50 }, { time: 2, x: 84.18 }, { time: 2.4, x: 20 }]);
    expect(planFollowFraming([], window)).toEqual([]);
  });

  it("keeps a layout per shape through the operations", () => {
    let state = applyEditorOperations(stateWith(), [{ type: "set_canvas_shape", shape: "tall" }]).state;
    state = applyEditorOperations(state, [{ type: "set_screen_crop", screen: "crop", x: 30, camera: "band" }]).state;
    state = applyEditorOperations(state, [{ type: "set_screen_crop", shape: "square", screen: "fit" }]).state;
    expect(state.canvas?.shape).toBe("tall");
    expect(getCanvasLayout(state.canvas, "tall")).toMatchObject({ screen: "crop", x: 30, camera: "band" });
    expect(getCanvasLayout(state.canvas, "square")).toMatchObject({ screen: "fit", x: 50, camera: "bubble" });
    expect(getCanvasLayout(state.canvas, "wide")).toBeNull();
    expect(validateEditorStateSnapshot(state)).toBe(true);
    const points = applyEditorOperations(state, [{ type: "set_screen_crop", points: [{ time: 4, x: 70 }, { time: 1, x: 20 }] }]).state;
    expect(getCanvasLayout(points.canvas, "tall")?.points).toEqual([{ time: 1, x: 20 }, { time: 4, x: 70 }]);
    expect(() => applyEditorOperations(stateWith(), [{ type: "set_screen_crop", screen: "crop" }])).toThrow(/16:9 shows the whole picture/);
  });

  it("plans a following crop from the pointer, or says why it can't", () => {
    const recording: PointerRecording = {
      schemaVersion: 1, area: "screen", moves: [[0, 50, 50], [3, 90, 50]], clicks: [{ time: 6, x: 10, y: 40, button: "left" }],
      shortcuts: [], capturedClicks: true, capturedShortcuts: false
    };
    const state = applyEditorOperations(stateWith(), [{ type: "set_screen_crop", shape: "tall", screen: "follow" }], {
      pointer: { recording, itemId: "p:screen" }
    }).state;
    expect(getCanvasLayout(state.canvas, "tall")?.points.map((point) => point.time)).toEqual([0, 3, 6]);
    expect(() => applyEditorOperations(stateWith(), [{ type: "set_screen_crop", shape: "tall", screen: "follow" }]))
      .toThrow(/no pointer data/);
  });

  it("builds the crop as an FFmpeg expression with the same easing", () => {
    const crop = createFramingCrop({ window: 0.5625, smoothing: 1, points: [{ time: 0, value: 0 }, { time: 3, value: 0.4375 }] }, 1920, 1080);
    expect(crop.width).toBe(1080);
    expect(crop.height).toBe(1080);
    expect(crop.x).toBe("if(lt(t,0),0,if(lt(t,2),0,if(lt(t,3),0+(840-0)*min(1,max(0,(t-2)/1))*min(1,max(0,(t-2)/1))*(3-2*min(1,max(0,(t-2)/1))),840)))");
  });
});

describe("a cropped export", () => {
  let directory = "";
  let root = "";
  const project = { id: "p", tracks: { screen: { path: "media/screen.mp4" } } } as unknown as ProjectFile;
  const exportShape = (name: string, state: EditorStateSnapshot) => exportEditorProjectToPath({
    rootPath: root, project, outputPath: path.join(directory, name), format: "mp4", resolution: "720p", shape: "tall",
    subtitleMode: "none", chapters: false,
    document: { imports: [], state } as unknown as EditorProjectStateFile
  });
  const averageAt = async (file: string, time: number) => {
    const { stdout } = await exec(resolveFfmpegPath(), [
      "-v", "error", "-i", path.join(directory, file), "-ss", String(time), "-frames:v", "1", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"
    ], { encoding: "buffer" });
    return [...stdout];
  };

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-canvas-test-"));
    root = path.join(directory, "project");
    await fs.mkdir(path.join(root, "media"), { recursive: true });
    // Red on the left half, blue on the right.
    await exec(resolveFfmpegPath(), [
      "-y", "-f", "lavfi", "-i", "color=c=blue:s=640x360:r=30:d=3,drawbox=x=0:y=0:w=320:h=360:color=red:t=fill",
      "-pix_fmt", "yuv420p", path.join(root, "media", "screen.mp4")
    ]);
  }, 60_000);

  afterAll(async () => {
    if (directory) await fs.rm(directory, { recursive: true, force: true });
  });

  it("fills a 9:16 frame with the crop and moves it between points", async () => {
    const base = { ...stateWith(), timelineSegments: [{ ...segments[0], end: 3 }] };
    const state = applyEditorOperations(base, [
      { type: "set_canvas_shape", shape: "tall" },
      { type: "set_screen_crop", screen: "crop", smoothing: 0.5, points: [{ time: 0, x: 0 }, { time: 2, x: 100 }] }
    ]).state;
    await exportShape("moving.mp4", state);
    const probe = await exec(resolveFfmpegPath(), ["-hide_banner", "-i", path.join(directory, "moving.mp4")]).catch((error: { stderr: string }) => error);
    expect(probe.stderr).toMatch(/720x1280/);
    const early = await averageAt("moving.mp4", 0.5);
    const late = await averageAt("moving.mp4", 2.5);
    expect(early[0]).toBeGreaterThan(early[2] * 2);
    expect(late[2]).toBeGreaterThan(late[0] * 2);
    // A fitting layout keeps the old look: the whole picture over a blurred fill.
    const fit = applyEditorOperations(state, [{ type: "set_screen_crop", screen: "fit" }]).state;
    await exportShape("fit.mp4", fit);
    const whole = await averageAt("fit.mp4", 0.5);
    expect(Math.abs(whole[0] - whole[2])).toBeLessThan(60);
  }, 180_000);
});

describe("exporting several shapes", () => {
  it("picks shapes in a fixed order, keeping at least one", () => {
    let pick = toggleExportShape({ shape: "wide", alsoShapes: [] }, "tall");
    expect(pick).toEqual({ shape: "wide", alsoShapes: ["tall"] });
    pick = toggleExportShape(pick, "square");
    expect(getExportShapes({ format: "mp4", ...pick })).toEqual(["wide", "tall", "square"]);
    pick = toggleExportShape(pick, "wide");
    expect(pick).toEqual({ shape: "tall", alsoShapes: ["square"] });
    expect(toggleExportShape({ shape: "tall", alsoShapes: [] }, "tall")).toEqual({ shape: "tall", alsoShapes: [] });
    expect(getExportShapes({ format: "mp3", shape: "wide", alsoShapes: ["tall"] })).toEqual(["wide"]);
  });

  it("names one file per shape", () => {
    const settings = { ...defaultExportSettings, shape: "wide" as const, alsoShapes: ["tall" as const, "portrait" as const] };
    expect(getExportShapes(settings).map((shape) => shapeFileName("walkthrough", settings, shape, false)))
      .toEqual(["walkthrough.mp4", "walkthrough-vertical.mp4", "walkthrough-portrait.mp4"]);
    expect(shapeFileName("my cut", settings, "tall", true)).toBe("my cut-vertical.mp4");
    expect(shapeFileName("my cut", settings, "wide", true)).toBe("my cut.mp4");
  });

  it("remembers the extra shapes, dropping bad ones", () => {
    const stored = JSON.stringify({ ...defaultExportSettings, shape: "tall", alsoShapes: ["tall", "square", "banner"] });
    expect(loadExportSettings({ getItem: () => stored }).alsoShapes).toEqual(["square"]);
  });
});

describe("the canvas controls", () => {
  const props = (patch: Partial<CanvasShapeSectionProps> = {}): CanvasShapeSectionProps => ({
    shape: "tall",
    layout: createCanvasLayout(),
    hasPointer: false,
    hasCamera: true,
    safeAreas: false,
    error: null,
    onShape: () => undefined,
    onLayout: () => undefined,
    onFollow: () => undefined,
    onResetFraming: () => undefined,
    onAddPoint: () => undefined,
    onSafeAreas: () => undefined,
    ...patch
  });

  it("shows only the shape picker for 16:9", () => {
    const html = renderToStaticMarkup(createElement(CanvasShapeSection, props({ shape: "wide", layout: null })));
    expect(html).toContain("1920 × 1080");
    expect(html).not.toContain("data-canvas-screen");
  });

  it("offers fit, follow and crop, with follow needing pointer data", () => {
    const html = renderToStaticMarkup(createElement(CanvasShapeSection, props()));
    expect(html).toContain("1080 × 1920");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-canvas-screen="follow"|<button[^>]*data-canvas-screen="follow"[^>]*disabled=""/);
    expect(html).toContain("Following the cursor needs a recording made with this version.");
    const crop = renderToStaticMarkup(createElement(CanvasShapeSection, props({
      hasPointer: true, layout: { ...createCanvasLayout(), screen: "crop", points: [{ time: 1, x: 20 }, { time: 3, x: 70 }] }
    })));
    expect(crop).toContain("2 framing points");
    expect(crop).toContain("Reset to centre");
    expect(crop).not.toContain(">Position<");
  });

  it("frames the picture by the crop and fits it otherwise", () => {
    const render = (screen: "fit" | "crop", x: number) => renderToStaticMarkup(createElement(CanvasViewport, {
      shape: "tall", layout: { ...createCanvasLayout(), screen, x }, currentTime: 0, zoom: 1,
      mainVideoRef: createRef<HTMLVideoElement>(), cameraRef: createRef<HTMLVideoElement>(), showCamera: false,
      safeAreas: true, editable: true, onFrame: () => undefined, children: createElement("span", null, "frame")
    }));
    const fit = render("fit", 50);
    expect(fit).toContain("top:34.1796875%");
    expect(fit).not.toContain("data-canvas-drag");
    const crop = render("crop", 100);
    // The window sits at the right edge: the picture is pushed left by (1 - window) / window.
    expect(crop).toMatch(/left:-216\.0\d*%/);
    expect(crop).toContain("data-canvas-drag");
    expect(crop).toContain("Caption and app buttons sit here");
  });
});
