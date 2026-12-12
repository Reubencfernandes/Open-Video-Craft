import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ExportDialog } from "../src/renderer/editor/ExportDialog";
import type { ExportDialogProps } from "../src/renderer/editor/ExportDialog";
import { describeFinishedExport, ExportFinishedCard } from "../src/renderer/editor/ExportFinishedCard";
import {
  defaultExportSettings,
  describeEstimate,
  describeRange,
  exportFileStem,
  matchExportPreset
} from "../src/renderer/editor/export-settings";

function render(overrides: Partial<ExportDialogProps> = {}) {
  return renderToStaticMarkup(createElement(ExportDialog, {
    settings: defaultExportSettings,
    hasSubtitles: true,
    selectionAvailable: false,
    range: { start: 0, end: 168 },
    rangeFromSelection: false,
    outputDuration: 168,
    fileName: "release-walkthrough.mp4",
    folder: "C:\\Users\\me\\Videos\\Open Video Craft",
    exporting: false,
    exportProgress: null,
    exportRun: null,
    previewFrameAt: () => null,
    onClose: () => undefined,
    onCancelExport: () => undefined,
    onExport: () => undefined,
    onChangeSettings: () => undefined,
    onApplyPreset: () => undefined,
    onChangeSaveTarget: () => undefined,
    ...overrides
  }));
}

describe("ExportDialog", () => {
  it("lays out every setting from the Export board with the YouTube preset picked", () => {
    const html = render();
    expect(html).toContain("w-[min(94vw,600px)]");
    expect(html).toContain("z-[80]");
    for (const label of ["Preset", "Format", "Resolution", "Frame rate", "Quality", "Shape", "Subtitles", "Range", "Save as"]) {
      expect(html).toContain(`>${label}</span>`);
    }
    expect(html).toMatch(/aria-pressed="true" data-export-preset="youtube"/);
    expect(html).toContain('data-preset-logo="slack"');
    expect(html).toContain("4K");
    expect(html).toContain("Also save a thumbnail (PNG)");
    expect(html).toContain("Videos › Open Video Craft");
    expect(html).toContain("release-walkthrough.mp4");
    expect(html).not.toContain("shadow-[0_28px");
    expect(html).not.toContain("themed-select");
  });

  it("hides picture settings for audio and warns about long GIFs", () => {
    const audio = render({ settings: { ...defaultExportSettings, format: "mp3" } });
    expect(audio).not.toContain(">Resolution</span>");
    expect(audio).not.toContain("thumbnail");
    expect(audio).toContain(">Range</span>");

    const gif = render({ settings: { ...defaultExportSettings, format: "gif" }, outputDuration: 50 });
    expect(gif).toContain("GIFs get big fast");
    expect(gif).toContain("480 px at 15 fps");
  });

  it("disables Selection only until there is a selection, and says where it comes from", () => {
    expect(render()).toMatch(/<button[^>]*disabled=""[^>]*>Selection only<\/button>/);
    const selected = render({
      settings: { ...defaultExportSettings, range: "selection" },
      selectionAvailable: true,
      rangeFromSelection: true,
      range: { start: 20, end: 70 },
      outputDuration: 50
    });
    expect(selected).toContain("00:20 – 01:10 · 50 s, from your timeline selection");
  });

  it("shows the exporting card with position, frames and progress", () => {
    const html = render({
      exporting: true,
      exportProgress: { jobId: "job", percent: 42, message: "Rendering video…" },
      exportRun: { settings: defaultExportSettings, fileName: "release-walkthrough.mp4", outputDuration: 168, startedAt: Date.now() - 10_000 }
    });
    expect(html).toContain('data-export-stage="exporting"');
    expect(html).toContain("01:11 / 02:48");
    expect(html).toContain("Frame 4,234 of 10,080");
    expect(html).toContain("1080p · 60 fps · MP4");
    expect(html).toContain("42%");
    expect(html).toContain("Cancel export");
  });
});

describe("export settings", () => {
  it("switches the preset to Custom when a value changes", () => {
    expect(matchExportPreset(defaultExportSettings)).toBe("youtube");
    expect(matchExportPreset({ ...defaultExportSettings, quality: "small" })).toBe("custom");
    expect(matchExportPreset({ ...defaultExportSettings, frameRate: 30, quality: "balanced", shape: "tall" })).toBe("reels");
  });

  it("estimates size and time, and names files by shape and range", () => {
    expect(describeEstimate(defaultExportSettings, 168)).toBe("284 MB · about 1 min 55 s on this computer");
    expect(describeEstimate({ ...defaultExportSettings, format: "mp3" }, 168)).toBe("4 MB · about 4 s on this computer");
    expect(describeRange({ start: 0, end: 168 }, false)).toBe("00:00 – 02:48 · 2 min 48 s");
    expect(exportFileStem("demo", { ...defaultExportSettings, shape: "tall", range: "selection" }, false)).toBe("demo-vertical-clip");
    expect(exportFileStem("my pick", { ...defaultExportSettings, shape: "tall" }, true)).toBe("my pick");
  });
});

describe("ExportFinishedCard", () => {
  it("names the file, its size and what came with it, with Show in folder", () => {
    const finished = { path: "C:\\out\\demo.mp4", bytesWritten: 3 * 1024 * 1024, subtitlesBurnedIn: true, thumbnailPath: "C:\\out\\demo.png" };
    expect(describeFinishedExport(finished)).toBe("demo.mp4 · 3.0 MB · subtitles burned in · thumbnail saved");
    const html = renderToStaticMarkup(createElement(ExportFinishedCard, { finished, onReveal: () => undefined, onDismiss: () => undefined }));
    expect(html).toContain("Export finished");
    expect(html).toContain("Show in folder");
  });
});
