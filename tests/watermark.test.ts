import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyEditorOperations, createDefaultEditorState, validateEditorStateSnapshot } from "../src/shared/editor-domain";
import {
  createFinishingFilters,
  createWatermarkSourceFilter,
  exportTimelineComposition,
  getWatermarkMargin,
  resolveFfmpegPath
} from "../src/main/ffmpeg";

const exec = promisify(execFile);

describe("set_watermark", () => {
  it("sets, adjusts and removes the watermark", () => {
    const base = createDefaultEditorState();
    expect(() => applyEditorOperations(base, [{ type: "set_watermark", corner: "top-left" }])).toThrow(/importId/);
    let state = applyEditorOperations(base, [{ type: "set_watermark", importId: "logo" }]).state;
    expect(state.watermark).toEqual({ importId: "logo", corner: "bottom-right", opacity: 70, size: 12 });
    state = applyEditorOperations(state, [{ type: "set_watermark", corner: "top-left", opacity: 60 }]).state;
    expect(state.watermark).toMatchObject({ importId: "logo", corner: "top-left", opacity: 60 });
    expect(validateEditorStateSnapshot(state)).toBe(true);
    state = applyEditorOperations(state, [{ type: "set_watermark", importId: null }]).state;
    expect(state.watermark).toBeNull();
  });
});

describe("watermark filters", () => {
  it("scales the image to its share of the width and pins it in the corner", () => {
    expect(createWatermarkSourceFilter(3, { opacity: 60, size: 10 }, 1920, "wm")).toBe(
      "[3:v]scale=192:-2,format=rgba,colorchannelmixer=aa=0.6[wm]"
    );
    expect(getWatermarkMargin(1920)).toBe(58);
    expect(createFinishingFilters({
      content: [1920, 1080],
      frame: [1920, 1080],
      watermark: { label: "wm", corner: "bottom-right", margin: 58 }
    })).toEqual(["null[wmbase];[wmbase][wm]overlay=main_w-overlay_w-58:main_h-overlay_h-58:format=auto"]);
  });
});

describe("watermark export", () => {
  let directory: string;
  beforeEach(async () => { directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-watermark-")); });
  afterEach(async () => { await fs.rm(directory, { recursive: true, force: true }); });

  async function pixel(file: string, x: number, y: number): Promise<number[]> {
    const { stdout } = await exec(resolveFfmpegPath(), [
      "-v", "error", "-ss", "0.5", "-i", file, "-frames:v", "1", "-vf", `format=rgb24,crop=1:1:${x}:${y}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"
    ], { encoding: "buffer" });
    return [...stdout.subarray(0, 3)];
  }

  it("draws the logo in the chosen corner of the finished frame", async () => {
    const ffmpeg = resolveFfmpegPath();
    const clip = path.join(directory, "clip.mp4");
    const logo = path.join(directory, "logo.png");
    const output = path.join(directory, "result.mp4");
    await exec(ffmpeg, ["-y", "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=30:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip]);
    await exec(ffmpeg, ["-y", "-f", "lavfi", "-i", "color=c=white:s=64x64", "-frames:v", "1", logo]);
    await exportTimelineComposition({
      videoSegments: [{ path: clip, kind: "video", start: 0, end: 1, sourceStart: 0, volume: 1, hasAudio: false }],
      audioSegments: [],
      outputPath: output, format: "mp4", resolution: "720p", trimStart: 0, trimEnd: null,
      watermark: { path: logo, corner: "bottom-right", opacity: 100, size: 10 }
    });
    // 1280 wide: a 128 px logo, 38 px from the right and bottom edges.
    const inside = await pixel(output, 1280 - 38 - 64, 720 - 38 - 64);
    const outside = await pixel(output, 200, 200);
    expect(Math.min(...inside)).toBeGreaterThan(200);
    expect(outside[2]).toBeGreaterThan(150);
    expect(outside[0]).toBeLessThan(80);
  }, 60_000);
});
