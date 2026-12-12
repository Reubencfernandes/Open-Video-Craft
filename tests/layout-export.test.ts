import { execFile } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportEditorProjectToPath } from "../src/main/composition-export";
import { getCameraPieces, getExportBackground } from "../src/main/export-layout";
import { resolveFfmpegPath } from "../src/main/ffmpeg";
import {
  createCameraContentFilter,
  createWindowsExpression,
  getScreenRect,
  rasterizeLinearGradient
} from "../src/main/layout-filters";
import { previewBackgrounds } from "../src/renderer/editor/backgrounds";
import { createDefaultEditorState } from "../src/shared/editor-domain";
import { getCompositionCamera, getCompositionScreen } from "../src/shared/editor-domain/layout-presets";
import type { EditorStateSnapshot, TimelineSegment } from "../src/shared/editor-domain";
import type { EditorProjectStateFile, ProjectFile } from "../src/shared/types";

const exec = promisify(execFile);

describe("the layout the export draws", () => {
  it("puts the screen in its frame, moved and resized like the preview", () => {
    const state = createDefaultEditorState();
    expect(getCompositionScreen({ ...state, layoutMode: "bubble" }, 16 / 9))
      .toEqual({ box: { x: 6, y: 6, width: 88, height: 88 }, fit: "contain", radius: 16 });
    expect(getCompositionScreen({ ...state, layoutMode: "bubble", screenPosition: { x: 10, y: 0, scale: 50 } }, 16 / 9).box)
      .toEqual({ x: 36.8, y: 28, width: 44, height: 44 });
    expect(getCompositionScreen({ ...state, layoutMode: "side-by-side", videoCornerStyle: "flat" }, 16 / 9))
      .toEqual({ box: { x: 40, y: 0, width: 60, height: 100 }, fit: "cover", radius: 0 });
    expect(getCompositionScreen({ ...state, layoutMode: "camera-only" }, null).box).toEqual({ x: 0, y: 0, width: 100, height: 100 });
    // 1280 wide: soft corners are 16 preview pixels of a 960-wide preview.
    expect(getScreenRect(getCompositionScreen({ ...state, layoutMode: "bubble" }, 16 / 9), 1280, 720))
      .toEqual({ x: 77, y: 43, width: 1126, height: 634, radius: 21 });
  });

  it("places the camera for each layout", () => {
    const state = { ...createDefaultEditorState(), cameraFrame: { x: 72, y: 50, size: 20 } };
    expect(getCompositionCamera({ ...state, layoutMode: "bubble" })).toMatchObject({
      box: { x: 72, y: 50, width: 20 }, shape: "circle", border: { width: 4, color: "#ffffff" }, freeform: true
    });
    expect(getCompositionCamera({ ...state, layoutMode: "side-by-side" }))
      .toEqual({ box: { x: 0, y: 0, width: 40, height: 100 }, shape: "square", border: null, freeform: false });
    expect(getCompositionCamera({ ...state, layoutMode: "camera-only", cameraBorderStyle: "none" })?.box)
      .toEqual({ x: 0, y: 0, width: 100, height: 100 });
    expect(getCompositionCamera({ ...state, layoutMode: "screen-only" })).toBeNull();
  });

  it("plays the camera with the screen recording's clips, inside the range and the recording", () => {
    const segments: TimelineSegment[] = [
      { id: "intro", itemId: "logo", track: "video", lane: 0, start: 0, end: 1, sourceStart: 0 },
      { id: "a", itemId: "p:screen", track: "video", lane: 0, start: 1, end: 10, sourceStart: 0 },
      { id: "b", itemId: "p:screen", track: "video", lane: 0, start: 10, end: 13, sourceStart: 11 }
    ];
    expect(getCameraPieces(segments, "p:screen", 2, 12, 11.5)).toEqual([
      { start: 0, end: 8, sourceStart: 1 },
      { start: 8, end: 8.5, sourceStart: 11 }
    ]);
    expect(createWindowsExpression([[0, 8], [8, 8.5], [9, 10]])).toBe("between(t,0,8.5)+between(t,9,10)");
  });

  it("crops the camera for its zoom and pan, and mirrors it", () => {
    expect(createCameraContentFilter({ x: 0, y: 0, scale: 100, mirrored: false }, 200, 200)).toBe("");
    expect(createCameraContentFilter({ x: 10, y: 0, scale: 200, mirrored: false }, 200, 200))
      .toBe("crop=w=100:h=100:x=40:y=50,scale=200:200,");
    expect(createCameraContentFilter({ x: 10, y: 0, scale: 200, mirrored: true }, 200, 200))
      .toBe("crop=w=100:h=100:x=60:y=50,scale=200:200,hflip,");
  });

  it("draws gradients the way CSS does and shares the background list with the preview", () => {
    const pixels = rasterizeLinearGradient(10, 2, 90, ["#ff0000", "#0000ff"]);
    expect([pixels[0], pixels[2]]).toEqual([242, 13]);
    expect([pixels[36], pixels[38]]).toEqual([13, 242]);
    const shade = rasterizeLinearGradient(4, 4, 135, ["rgb(0 0 0 / 0.08)", "rgb(0 0 0 / 0.34)"]);
    expect(shade[3]).toBeLessThan(shade[shade.length - 1]);
    expect(previewBackgrounds["real-world-1"]).toMatch(/^linear-gradient\(135deg, rgb\(0 0 0 \/ 0\.08\), rgb\(0 0 0 \/ 0\.34\)\), url\(".*scene-skyline.*"\)$/);
    expect(previewBackgrounds["animated-1"]).toBe("linear-gradient(120deg, #22d3ee, #6d28d9, #db2777)");
    const marble = getExportBackground({ backgroundStyle: "real-world-6", customBackgroundImportId: null }, null);
    expect(marble).toMatchObject({ kind: "image", shade: [0.08, 0.2] });
    expect(marble?.kind === "image" && existsSync(marble.path)).toBe(true);
  });
});

describe("an export with the layout and the camera", () => {
  let directory = "";
  let root = "";
  const project = {
    id: "p",
    tracks: { screen: { path: "media/screen.mp4" }, camera: { path: "media/camera.mp4" } }
  } as unknown as ProjectFile;
  const screen: TimelineSegment = { id: "a", itemId: "p:screen", track: "video", lane: 0, start: 0, end: 4, sourceStart: 0 };
  const base = (): EditorStateSnapshot => ({
    ...createDefaultEditorState(),
    timelineSegments: [screen],
    layoutMode: "bubble",
    backgroundStyle: "animated-1",
    cameraFrame: { x: 70, y: 55, size: 20 },
    cameraShape: "circle",
    cameraBorderStyle: "light"
  });
  const exportWith = async (name: string, state: EditorStateSnapshot, shape?: "tall") => {
    await exportEditorProjectToPath({
      rootPath: root, project, outputPath: path.join(directory, name), format: "mp4", resolution: "720p",
      subtitleMode: "none", chapters: false, shape,
      document: { imports: [], state } as unknown as EditorProjectStateFile
    });
  };
  const colourAt = async (file: string, time: number, x: number, y: number, size = 2) => {
    const { stdout } = await exec(resolveFfmpegPath(), [
      "-v", "error", "-ss", String(time), "-i", path.join(directory, file), "-frames:v", "1",
      "-vf", `crop=${size}:${size}:${x}:${y},scale=${size}:${size},scale=1:1:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"
    ], { encoding: "buffer" });
    return [...stdout];
  };
  const isRed = ([r, g, b]: number[]) => r > 180 && g < 80 && b < 80;
  const isGreen = ([r, g, b]: number[]) => g > 100 && r < 60 && b < 60;

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-layout-test-"));
    root = path.join(directory, "project");
    await fs.mkdir(path.join(root, "media"), { recursive: true });
    await exec(resolveFfmpegPath(), ["-y", "-f", "lavfi", "-i", "color=c=green:s=640x360:r=30:d=4", "-pix_fmt", "yuv420p", path.join(root, "media", "screen.mp4")]);
    await exec(resolveFfmpegPath(), ["-y", "-f", "lavfi", "-i", "color=c=red:s=320x240:r=30:d=4", "-pix_fmt", "yuv420p", path.join(root, "media", "camera.mp4")]);
  }, 60_000);

  afterAll(async () => {
    if (directory) await fs.rm(directory, { recursive: true, force: true });
  });

  it("draws the background, the rounded screen frame and the bordered camera bubble", async () => {
    await exportWith("bubble.mp4", base());
    expect(isGreen(await colourAt("bubble.mp4", 1, 640, 300))).toBe(true);
    // The camera: 20 % wide at x 70 %, y 55 % of 1280 × 720, so its centre is at 1024, 524.
    expect(isRed(await colourAt("bubble.mp4", 1, 1023, 523))).toBe(true);
    // Its white border along the top edge, 5 px deep.
    expect(Math.min(...await colourAt("bubble.mp4", 1, 1023, 397))).toBeGreaterThan(190);
    // The cyan start of the gradient in the top-left corner, outside the screen.
    const corner = await colourAt("bubble.mp4", 1, 10, 10);
    expect(corner[1]).toBeGreaterThan(150);
    expect(corner[2]).toBeGreaterThan(150);
    // The screen's rounded corner lets the background through; just inside, it is the screen.
    expect(isGreen(await colourAt("bubble.mp4", 1, 78, 44))).toBe(false);
    expect(isGreen(await colourAt("bubble.mp4", 1, 110, 80))).toBe(true);
  }, 120_000);

  it("splits the frame for side by side and fills it for camera only", async () => {
    await exportWith("side.mp4", { ...base(), layoutMode: "side-by-side", videoCornerStyle: "flat" });
    expect(isRed(await colourAt("side.mp4", 1, 250, 360))).toBe(true);
    expect(isGreen(await colourAt("side.mp4", 1, 900, 360))).toBe(true);
    // A hidden area covers what it covers in the preview: the top-left quarter
    // of the screen's frame (x 512–896, y 0–360), though the frame crops the picture.
    await exportWith("side-hidden.mp4", {
      ...base(), layoutMode: "side-by-side", videoCornerStyle: "flat",
      redactions: [{ id: "h", label: "Key", start: 0, end: 4, x: 0, y: 0, width: 50, height: 50, style: "solid", strength: 50, follow: false }]
    });
    expect(Math.max(...await colourAt("side-hidden.mp4", 1, 600, 60))).toBeLessThan(40);
    expect(isGreen(await colourAt("side-hidden.mp4", 1, 1100, 600))).toBe(true);
    await exportWith("camera.mp4", { ...base(), layoutMode: "camera-only", cameraShape: "square", cameraBorderStyle: "none" });
    expect(isRed(await colourAt("camera.mp4", 1, 640, 360))).toBe(true);
    expect(isRed(await colourAt("camera.mp4", 1, 5, 5))).toBe(true);
  }, 180_000);

  it("moves the camera along its keyframes and hides it at zero opacity", async () => {
    await exportWith("moving.mp4", {
      ...base(),
      keyframes: [
        { target: "camera", property: "x", time: 0.5, value: 20, easing: "linear" },
        { target: "camera", property: "x", time: 3, value: 80, easing: "linear" }
      ]
    });
    expect(isRed(await colourAt("moving.mp4", 0.3, 255, 523))).toBe(true);
    expect(isRed(await colourAt("moving.mp4", 0.3, 1023, 523))).toBe(false);
    expect(isRed(await colourAt("moving.mp4", 3.5, 1023, 523))).toBe(true);
    await exportWith("hidden.mp4", { ...base(), keyframes: [{ target: "camera", property: "opacity", time: 0, value: 0, easing: "linear" }] });
    expect(isRed(await colourAt("hidden.mp4", 1, 1023, 523))).toBe(false);
  }, 180_000);

  it("puts the camera in a band across the top of a 9:16 export", async () => {
    await exportWith("tall.mp4", {
      ...base(),
      canvas: { shape: "tall", layouts: { tall: { screen: "crop", x: 50, camera: "band", points: [], smoothing: 0.6 } } }
    }, "tall");
    // 720 × 1280: the band is the top 30 %, the screen fills the middle of the crop.
    expect(isRed(await colourAt("tall.mp4", 1, 360, 150))).toBe(true);
    expect(isGreen(await colourAt("tall.mp4", 1, 360, 800))).toBe(true);
  }, 120_000);
});
