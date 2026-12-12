import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addBrandKitParts,
  applyEditorOperations,
  createDefaultEditorState,
  getBrandPartState,
  removeBrandKitPart,
  validateEditorStateSnapshot
} from "../src/shared/editor-domain";
import type { BrandKitInput, EditorStateSnapshot } from "../src/shared/editor-domain";
import { applyBrandKitPatch, createDefaultBrandKit, normalizeBrandKit } from "../src/shared/brand-kit";
import { BrandKitStore } from "../src/main/brand-kit";
import { createLowerThirdFilters, exportTimelineComposition, resolveFfmpegPath } from "../src/main/ffmpeg";

const exec = promisify(execFile);

const kit: BrandKitInput = {
  color: "#2563eb",
  font: "sans",
  watermark: { corner: "bottom-right", opacity: 60, size: 10 },
  lowerThird: { name: "Jordan Lee", role: "Developer advocate" },
  logoImportId: "logo",
  intro: { importId: "intro", duration: 3 },
  outro: { importId: "outro", duration: 4 }
};

function project(): EditorStateSnapshot {
  return {
    ...createDefaultEditorState(),
    timelineSegments: [{ id: "s:segment-1", itemId: "s", track: "video", lane: 0, start: 0, end: 20, sourceStart: 0 }],
    subtitles: [{ id: "c1", start: 2, end: 4, text: "Hi there", words: [{ text: "Hi", start: 2, end: 2.5 }, { text: "there", start: 2.5, end: 4 }] }],
    markers: [{ id: "m", time: 5, title: "Step", chapter: true }],
    trimRange: { start: 0, end: 20 }
  };
}

describe("brand kit settings", () => {
  it("keeps valid fields and rejects bad changes", () => {
    const loaded = normalizeBrandKit({ name: "Lumen", color: "#ZZZZZZ", font: "comic", watermark: { opacity: 300 }, logo: { fileName: "x.png", storedName: "../../evil.png" } });
    expect(loaded).toMatchObject({ name: "Lumen", color: "#2563eb", font: "sans", logo: null });
    expect(loaded.watermark.opacity).toBe(100);
    expect(applyBrandKitPatch(createDefaultBrandKit(), { color: "#16A34A", lowerThird: { name: "Jo" } })).toMatchObject({ color: "#16a34a", lowerThird: { name: "Jo", role: "" } });
    expect(() => applyBrandKitPatch(createDefaultBrandKit(), { color: "red" })).toThrow(/hex colour/);
    expect(() => applyBrandKitPatch(createDefaultBrandKit(), { watermark: { size: 90 } })).toThrow(/4–40/);
  });

  describe("store", () => {
    let directory: string;
    beforeEach(async () => { directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-brand-")); });
    afterEach(async () => { await fs.rm(directory, { recursive: true, force: true }); });

    it("copies files into its own folder and replaces them cleanly", async () => {
      const store = new BrandKitStore(directory, { size: async () => ({ width: 512, height: 512 }), durationMs: async () => 3000 });
      const logo = path.join(directory, "logo.png");
      const intro = path.join(directory, "intro.mp4");
      await fs.writeFile(logo, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      await fs.writeFile(intro, "video");
      await expect(store.setFile("logo", intro)).rejects.toThrow(/image/);

      let view = await store.setFile("logo", logo);
      expect(view.logo).toMatchObject({ fileName: "logo.png", width: 512, height: 512 });
      expect(view.logoUrl).toMatch(/^data:image\/png;base64,/);
      const firstCopy = view.logo!.storedName;

      view = await store.setFile("logo", logo);
      expect(view.logo!.storedName).not.toBe(firstCopy);
      expect(await fs.readdir(path.join(directory, "brand-kit"))).toEqual([view.logo!.storedName]);

      view = await store.setFile("intro", intro);
      expect(view.intro?.duration).toBe(3);
      await store.update({ name: "Lumen", lowerThird: { name: "Jordan Lee" } });
      expect(await new BrandKitStore(directory, { size: async () => null, durationMs: async () => null }).get())
        .toMatchObject({ name: "Lumen", lowerThird: { name: "Jordan Lee" }, intro: { fileName: "intro.mp4" } });
      expect(await store.resolveFile("intro")).toBe(path.join(directory, "brand-kit", view.intro!.storedName));

      view = await store.clearFile("intro");
      expect(view.intro).toBeNull();
      expect(await store.resolveFile("intro")).toBeNull();
    });
  });
});

describe("adding the brand kit to a project", () => {
  it("puts the intro first, the outro last, and the lower third after the intro", () => {
    const { state, added } = addBrandKitParts(project(), kit, ["intro", "outro", "lower_third", "watermark"]);
    expect(added).toEqual(["intro", "outro", "lower_third", "watermark"]);
    expect(state.timelineSegments.map((segment) => [segment.itemId, segment.start, segment.end])).toEqual([
      ["intro", 0, 3], ["s", 3, 23], ["outro", 23, 27]
    ]);
    expect(state.subtitles[0]).toMatchObject({ start: 5, end: 7, words: [{ start: 5, end: 5.5 }, { start: 5.5, end: 7 }] });
    expect(state.markers?.[0].time).toBe(8);
    expect(state.trimRange).toEqual({ start: 0, end: 27 });
    expect(state.lowerThird).toEqual({ start: 3.5, end: 8.5, name: "Jordan Lee", role: "Developer advocate", color: "#2563eb", fontFamily: "sans" });
    expect(state.watermark).toEqual({ importId: "logo", corner: "bottom-right", opacity: 60, size: 10 });
    expect(getBrandPartState(state)).toEqual({ watermark: true, intro: true, outro: true, lower_third: true });
    expect(validateEditorStateSnapshot(state)).toBe(true);
  });

  it("skips parts that are already there or that the kit lacks", () => {
    const once = addBrandKitParts(project(), { ...kit, outro: null }, ["intro", "outro"]);
    expect(once.skipped).toEqual(["outro"]);
    const twice = addBrandKitParts(once.state, kit, ["intro"]);
    expect(twice.skipped).toEqual(["intro"]);
    expect(twice.state.timelineSegments).toHaveLength(2);
  });

  it("takes parts back out", () => {
    let state = addBrandKitParts(project(), kit, ["intro", "outro", "lower_third", "watermark"]).state;
    state = removeBrandKitPart(state, "intro");
    expect(state.timelineSegments.map((segment) => [segment.itemId, segment.start])).toEqual([["s", 0], ["outro", 20]]);
    expect(state.markers?.[0].time).toBe(5);
    state = removeBrandKitPart(state, "outro");
    expect(state.trimRange.end).toBe(20);
    state = removeBrandKitPart(removeBrandKitPart(state, "lower_third"), "watermark");
    expect(getBrandPartState(state)).toEqual({ watermark: false, intro: false, outro: false, lower_third: false });
  });

  it("queues apply_brand_kit for the open editor", () => {
    const result = applyEditorOperations(project(), [{ type: "apply_brand_kit", parts: ["watermark", "watermark"] }]);
    expect(result.state.pendingBrandKit?.parts).toEqual(["watermark"]);
    expect(validateEditorStateSnapshot(result.state)).toBe(true);
  });

  it("moves the lower third with ripple cuts", () => {
    const state = { ...project(), lowerThird: { start: 6, end: 11, name: "Jo", role: "", color: "#2563eb" } };
    const cut = applyEditorOperations(state, [{ type: "remove_ranges", ranges: [{ start: 1, end: 3 }], ripple: true }]).state;
    expect(cut.lowerThird).toMatchObject({ start: 4, end: 9 });
  });
});

describe("lower third render", () => {
  let directory: string;
  beforeEach(async () => { directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-lowerthird-")); });
  afterEach(async () => { await fs.rm(directory, { recursive: true, force: true }); });

  it("builds a bar, a box and two lines of text", () => {
    const filters = createLowerThirdFilters({ start: 1, end: 6, name: "Jordan Lee", role: "Developer advocate", color: "#2563eb" }, 1920, 1080);
    expect(filters).toHaveLength(4);
    expect(filters[0]).toMatch(/^drawbox=x=58:y=\d+:w=8:h=\d+:color=0x2563eb@1:t=fill:enable='between\(t,1,6\)'$/);
    expect(filters[2]).toContain("text='Jordan Lee'");
    expect(createLowerThirdFilters({ start: 1, end: 6, name: "Jo", role: " ", color: "#2563eb" }, 1920, 1080)).toHaveLength(3);
  });

  it("draws the brand bar in the export", async () => {
    const ffmpeg = resolveFfmpegPath();
    const clip = path.join(directory, "clip.mp4");
    const output = path.join(directory, "result.mp4");
    await exec(ffmpeg, ["-y", "-f", "lavfi", "-i", "color=c=gray:s=320x180:r=30:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip]);
    await exportTimelineComposition({
      videoSegments: [{ path: clip, kind: "video", start: 0, end: 1, sourceStart: 0, volume: 1, hasAudio: false }],
      audioSegments: [],
      outputPath: output, format: "mp4", resolution: "720p", trimStart: 0, trimEnd: null,
      lowerThird: { start: 0, end: 1, name: "Jordan Lee", role: "Developer advocate", color: "#ff0000" }
    });
    // 720p: the bar is 5 px wide at x=38, ending 58 px above the bottom.
    const { stdout } = await exec(ffmpeg, [
      "-v", "error", "-ss", "0.5", "-i", output, "-frames:v", "1", "-vf", "format=rgb24,crop=1:1:40:650", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"
    ], { encoding: "buffer" });
    const [red, green, blue] = [...stdout.subarray(0, 3)];
    expect(red).toBeGreaterThan(180);
    expect(green).toBeLessThan(80);
    expect(blue).toBeLessThan(80);
  }, 60_000);
});
