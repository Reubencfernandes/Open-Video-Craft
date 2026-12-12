import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ExportTargets, isSafeExportStem, sanitizeExportStem } from "../src/main/export-targets";

let root: string;
let defaultDirectory: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-export-targets-"));
  defaultDirectory = path.join(root, "Videos", "Open Video Craft");
});
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

describe("export targets", () => {
  it("writes into the default folder under a free name, creating the folder", async () => {
    const targets = new ExportTargets(() => defaultDirectory);
    const first = await targets.resolve(path.join(defaultDirectory, "demo-vertical.mp4"), "mp4");
    expect(first).toBe(path.join(defaultDirectory, "demo-vertical.mp4"));
    await fs.writeFile(first, "x");
    expect(await targets.resolve(first, "mp4")).toBe(path.join(defaultDirectory, "demo-vertical (2).mp4"));
  });

  it("refuses paths it cannot vouch for", async () => {
    const targets = new ExportTargets(() => defaultDirectory);
    await expect(targets.resolve(path.join(root, "elsewhere.mp4"), "mp4")).rejects.toThrow("Pick where to save");
    await expect(targets.resolve(path.join(defaultDirectory, "..", "escape.mp4"), "mp4")).rejects.toThrow("Pick where to save");
    await expect(targets.resolve(path.join(defaultDirectory, "demo.exe"), "mp4")).rejects.toThrow("does not match");
    await expect(targets.resolve("relative.mp4", "mp4")).rejects.toThrow("Pick where to save");
  });

  it("keeps a picked file's exact name, and only frees the name when the format changed", async () => {
    const targets = new ExportTargets(() => defaultDirectory);
    const picked = path.join(root, "picked.mp4");
    await fs.writeFile(picked, "old");
    await fs.writeFile(path.join(root, "picked.gif"), "old");
    expect(targets.rememberChosen(picked)).toEqual({ directory: root, stem: "picked", chosen: true });
    expect(await targets.resolve(picked, "mp4")).toBe(picked);
    expect(await targets.resolve(path.join(root, "picked.gif"), "gif")).toBe(path.join(root, "picked (2).gif"));
  });

  it("writes the other shapes next to a picked file without replacing anything", async () => {
    const targets = new ExportTargets(() => defaultDirectory);
    targets.rememberChosen(path.join(root, "demo.mp4"));
    expect(await targets.resolve(path.join(root, "demo-vertical.mp4"), "mp4")).toBe(path.join(root, "demo-vertical.mp4"));
    await fs.writeFile(path.join(root, "demo-wide.mp4"), "old");
    expect(await targets.resolve(path.join(root, "demo-wide.mp4"), "mp4")).toBe(path.join(root, "demo-wide (2).mp4"));
    await expect(targets.resolve(path.join(root, "demo-other.mp4"), "mp4")).rejects.toThrow("Pick where to save");
  });

  it("skips a name whose subtitle files are left from another export", async () => {
    const targets = new ExportTargets(() => defaultDirectory);
    await fs.mkdir(defaultDirectory, { recursive: true });
    await fs.writeFile(path.join(defaultDirectory, "demo.mp4"), "x");
    await fs.writeFile(path.join(defaultDirectory, "demo.fr.srt"), "x");
    expect(await targets.resolve(path.join(defaultDirectory, "demo.mp3"), "mp3")).toBe(path.join(defaultDirectory, "demo (2).mp3"));
    expect(await targets.resolve(path.join(defaultDirectory, "demo two.mp3"), "mp3")).toBe(path.join(defaultDirectory, "demo two.mp3"));
  });

  it("only reveals files this session exported", () => {
    const targets = new ExportTargets(() => defaultDirectory);
    targets.rememberFinished(path.join(root, "done.mp4"));
    expect(targets.isFinished(path.join(root, "done.mp4"))).toBe(true);
    expect(targets.isFinished(path.join(root, "other.mp4"))).toBe(false);
    expect(targets.isFinished(42)).toBe(false);
  });

  it("sanitizes and checks file stems", () => {
    expect(sanitizeExportStem("My demo: v2/final")).toBe("My demo- v2-final");
    expect(isSafeExportStem("My demo- v2-final-vertical-clip")).toBe(true);
    expect(isSafeExportStem("../up")).toBe(false);
    expect(isSafeExportStem("CON")).toBe(false);
    expect(isSafeExportStem("trailing.")).toBe(false);
  });
});
