import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportEditorProjectToPath } from "../src/main/composition-export";
import { createColorFilters, exportTimelineComposition, resolveFfmpegPath } from "../src/main/ffmpeg";
import {
  applyColorStages,
  applyEditorOperations,
  colorLooks,
  createDefaultEditorState,
  getAutoFix,
  getColorLookId,
  getColorStages,
  getEffectiveColor,
  getVignetteFactor,
  neutralColor,
  parseCubeLut,
  validateEditorStateSnapshot
} from "../src/shared/editor-domain";
import type { ColorSettings, EditorStateSnapshot, TimelineSegment } from "../src/shared/editor-domain";
import type { EditorProjectStateFile, ProjectFile } from "../src/shared/types";

const exec = promisify(execFile);

const invertCube = [
  "TITLE \"Invert\"", "LUT_3D_SIZE 2",
  // Red changes fastest: (r, g, b) -> (1 - r, 1 - g, 1 - b).
  "1 1 1", "0 1 1", "1 0 1", "0 0 1", "1 1 0", "0 1 0", "1 0 0", "0 0 0"
].join("\n");

function videoSegment(patch: Partial<TimelineSegment> = {}): TimelineSegment {
  return { id: "clip-1", itemId: "p:screen", track: "video", lane: 0, start: 0, end: 2, sourceStart: 0, ...patch };
}

describe("colour settings", () => {
  it("applies looks, adjustments and per-clip colour through set_color", () => {
    const start: EditorStateSnapshot = {
      ...createDefaultEditorState(),
      timelineSegments: [videoSegment(), videoSegment({ id: "clip-2", start: 2, end: 4 }), { ...videoSegment({ id: "mic", itemId: "p:audio" }), track: "audio" }]
    };
    let state = applyEditorOperations(start, [{ type: "set_color", look: "warm" }]).state;
    expect(getColorLookId(state.color)).toBe("warm");
    state = applyEditorOperations(state, [{ type: "set_color", temperature: 60 }]).state;
    expect(state.color?.temperature).toBe(60);
    expect(getColorLookId(state.color)).toBeNull();

    // One clip: starts from the whole video's colour, then wins over it.
    state = applyEditorOperations(state, [{ type: "set_color", segmentId: "clip-2", look: "mono" }]).state;
    expect(getEffectiveColor(state.color, state.timelineSegments[1])?.saturation).toBe(-100);
    expect(getEffectiveColor(state.color, state.timelineSegments[0])?.temperature).toBe(60);
    expect(validateEditorStateSnapshot(state)).toBe(true);

    state = applyEditorOperations(state, [{ type: "set_color", segmentId: "clip-2", reset: true }]).state;
    expect(state.timelineSegments[1]).not.toHaveProperty("color");
    state = applyEditorOperations(state, [{ type: "set_color", look: "none" }]).state;
    expect(state).not.toHaveProperty("color");

    expect(() => applyEditorOperations(state, [{ type: "set_color", segmentId: "mic", look: "warm" }])).toThrow(/no picture/);
    expect(() => applyEditorOperations(state, [{ type: "set_color", lut: "missing" }])).toThrow(/Unknown LUT/);
    expect(validateEditorStateSnapshot({ ...state, color: { ...neutralColor, vignette: -5 } })).toBe(false);
  });

  it("does the colour maths the shader and FFmpeg share", () => {
    expect(applyColorStages(getColorStages(neutralColor), [0.2, 0.5, 0.9]).map((value) => +value.toFixed(6))).toEqual([0.2, 0.5, 0.9]);
    // Full desaturation leaves every channel at the luma.
    const mono = applyColorStages(getColorStages({ ...neutralColor, saturation: -100 }), [1, 0, 0]);
    expect(mono[0]).toBeCloseTo(0.2126, 4);
    expect(mono[2]).toBeCloseTo(0.2126, 4);
    // Warm pushes red up and blue down.
    const warm = applyColorStages(getColorStages({ ...neutralColor, temperature: 50 }), [0.5, 0.5, 0.5]);
    expect(warm[0]).toBeGreaterThan(0.5);
    expect(warm[2]).toBeLessThan(0.5);
    expect(getVignetteFactor(0, 1)).toBe(1);
    expect(getVignetteFactor(1.1, 1)).toBe(0);
    expect(getVignetteFactor(0.5, 0)).toBe(1);
    expect(colorLooks.map((look) => look.label)).toEqual(["None", "Clean", "Warm", "Cool", "Mono", "Punchy"]);
  });

  it("auto-fixes a dark, blue camera with brightness and white balance only", () => {
    const fix = getAutoFix({ r: 0.18, g: 0.22, b: 0.32 });
    expect(fix.brightness).toBeGreaterThan(20);
    expect(fix.temperature).toBeGreaterThan(20);
    expect(getAutoFix({ r: 0.45, g: 0.47, b: 0.46 })).toEqual({ brightness: 0, temperature: 0 });
  });

  it("reads .cube LUTs and rejects broken ones", () => {
    const lut = parseCubeLut(invertCube);
    expect(lut.size).toBe(2);
    expect(lut.title).toBe("Invert");
    expect(Array.from(lut.data.slice(0, 6))).toEqual([1, 1, 1, 0, 1, 1]);
    expect(() => parseCubeLut("LUT_3D_SIZE 2\n0 0 0")).toThrow(/should have 8 colours/);
    expect(() => parseCubeLut("LUT_1D_SIZE 4")).toThrow(/1D LUT/);
    expect(() => parseCubeLut("0 0 0")).toThrow(/LUT_3D_SIZE/);
  });
});

describe("colour in a real export", () => {
  let directory = "";
  let quadrants = "";
  let grey = "";

  /** One pixel of an exported frame, 0–255 RGB. */
  async function pixel(file: string, x: number, y: number): Promise<number[]> {
    const { stdout } = await exec(resolveFfmpegPath(), [
      "-v", "error", "-ss", "0.5", "-i", file, "-frames:v", "1", "-vf", `format=rgb24,crop=1:1:${x}:${y}`, "-f", "rawvideo", "-"
    ], { encoding: "buffer" });
    return [...stdout];
  }

  async function exportWith(name: string, source: string, color: ColorSettings | null, lutPath: string | null = null): Promise<string> {
    const output = path.join(directory, `${name}.mp4`);
    await exportTimelineComposition({
      videoSegments: [{
        path: source, kind: "video", start: 0, end: 1, sourceStart: 0, volume: 1, hasAudio: false,
        color: color ? { stages: getColorStages(color), lutPath } : undefined
      }],
      audioSegments: [],
      outputPath: output, format: "mp4", resolution: "720p", trimStart: 0, trimEnd: null, quality: "best"
    });
    return output;
  }

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-color-test-"));
    quadrants = path.join(directory, "quadrants.mp4");
    grey = path.join(directory, "grey.mp4");
    await exec(resolveFfmpegPath(), [
      "-y", "-f", "lavfi", "-i", "color=c=0x305070:s=1280x720:r=30:d=1",
      "-vf", "drawbox=x=640:y=0:w=640:h=360:color=0xc08040:t=fill,drawbox=x=0:y=360:w=640:h=360:color=0xa0a0a0:t=fill," +
        "drawbox=x=640:y=360:w=640:h=360:color=0x40a050:t=fill",
      "-pix_fmt", "yuv420p", "-crf", "1", quadrants
    ]);
    await exec(resolveFfmpegPath(), ["-y", "-f", "lavfi", "-i", "color=c=0x808080:s=1280x720:r=30:d=1", "-pix_fmt", "yuv420p", grey]);
    await fs.writeFile(path.join(directory, "invert.cube"), invertCube);
  }, 60_000);

  afterAll(async () => {
    if (directory) await fs.rm(directory, { recursive: true, force: true });
  });

  it("grades each colour the way the preview maths predicts", async () => {
    const settings: ColorSettings = { ...neutralColor, brightness: 10, contrast: 30, saturation: 40, temperature: -30 };
    const plain = await exportWith("plain", quadrants, null);
    const graded = await exportWith("graded", quadrants, settings);
    const stages = getColorStages(settings);
    for (const [x, y] of [[320, 180], [960, 180], [320, 540], [960, 540]]) {
      const before = await pixel(plain, x, y);
      const expected = applyColorStages(stages, before.map((value) => value / 255) as [number, number, number]).map((value) => value * 255);
      const after = await pixel(graded, x, y);
      after.forEach((value, channel) => expect(Math.abs(value - expected[channel])).toBeLessThan(8));
    }
  }, 120_000);

  it("darkens the corners like the preview's vignette", async () => {
    const angle = getColorStages({ ...neutralColor, vignette: 100 }).vignetteAngle;
    const output = await exportWith("vignette", grey, { ...neutralColor, vignette: 100 });
    const centre = await pixel(output, 640, 360);
    expect(Math.abs(centre[1] - 128)).toBeLessThan(4);
    // 80 % of the way from the centre to the corner's distance, along the middle row.
    const distance = 0.8 * Math.hypot(640, 360);
    const edge = await pixel(output, Math.round(640 + distance), 360);
    expect(Math.abs(edge[1] - 128 * getVignetteFactor(0.8, angle))).toBeLessThan(6);
  }, 120_000);

  it("applies an imported LUT", async () => {
    const output = await exportWith("lut", quadrants, { ...neutralColor, lut: "invert" }, path.join(directory, "invert.cube"));
    const plain = await exportWith("plain-lut", quadrants, null);
    const before = await pixel(plain, 960, 180);
    const after = await pixel(output, 960, 180);
    after.forEach((value, channel) => expect(Math.abs(value - (255 - before[channel]))).toBeLessThan(8));
    expect(createColorFilters({ stages: getColorStages(neutralColor), lutPath: "C:\\luts\\a.cube" })).toContain("lut3d=file='C\\:/luts/a.cube'");
    expect(createColorFilters(undefined)).toBe("");
  }, 120_000);

  it("uses a clip's own colour and the project's LUT files", async () => {
    const root = path.join(directory, "project");
    await fs.mkdir(path.join(root, "media"), { recursive: true });
    await fs.mkdir(path.join(root, "luts"), { recursive: true });
    await fs.copyFile(quadrants, path.join(root, "media", "screen.mp4"));
    await fs.writeFile(path.join(root, "luts", "invert.cube"), invertCube);
    const project = { id: "p", tracks: { screen: { path: "media/screen.mp4" } } } as unknown as ProjectFile;
    const state: EditorStateSnapshot = {
      ...createDefaultEditorState(),
      color: { ...neutralColor, saturation: -100 },
      colorLuts: [{ id: "invert", name: "Invert", relativePath: "luts/invert.cube", size: 2 }],
      timelineSegments: [
        videoSegment({ end: 1 }),
        videoSegment({ id: "clip-2", start: 1, end: 2, color: { ...neutralColor, lut: "invert" } })
      ]
    };
    const output = path.join(directory, "project.mp4");
    await exportEditorProjectToPath({
      rootPath: root, project, outputPath: output, format: "mp4", resolution: "720p", subtitleMode: "none", chapters: false,
      document: { imports: [], state } as unknown as EditorProjectStateFile
    });
    const sample = async (time: number) => {
      const { stdout } = await exec(resolveFfmpegPath(), [
        "-v", "error", "-ss", String(time), "-i", output, "-frames:v", "1", "-vf", "format=rgb24,crop=1:1:960:180", "-f", "rawvideo", "-"
      ], { encoding: "buffer" });
      return [...stdout];
    };
    const first = await sample(0.5);
    // The whole video is mono: the orange quadrant turns grey.
    expect(Math.max(...first) - Math.min(...first)).toBeLessThan(10);
    // The second clip's own LUT inverts the orange (0xc08040) to blue-ish.
    const second = await sample(1.5);
    expect(second[2]).toBeGreaterThan(second[0] + 60);
  }, 120_000);
});
