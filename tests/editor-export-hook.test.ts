// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useEditorExport } from "../src/renderer/editor/useEditorExport";
import type { ProjectView } from "../src/shared/types";

let root: ReturnType<typeof createRoot>;
let state: ReturnType<typeof useEditorExport>;
let params: Parameters<typeof useEditorExport>[0];
const exportVideo = vi.fn(async (): Promise<unknown> => null);
const cancelExport = vi.fn(async () => true);
const getDefaultExportTarget = vi.fn(async (name: string) => ({ directory: "C:\\Users\\me\\Videos\\Open Video Craft", stem: name, chosen: false }));
const chooseExportTarget = vi.fn(async () => ({ directory: "D:\\Exports", stem: "final cut", chosen: true }));
const revealExport = vi.fn(async () => true);
const savedProject = { id: "project", name: "Demo" } as ProjectView;

function Harness() { state = useEditorExport(params); return null; }
beforeEach(async () => {
  vi.clearAllMocks();
  window.localStorage.clear();
  Object.defineProperty(window, "openVideoCraft", { configurable: true, value: {
    editor: {
      exportVideo, cancelExport, getDefaultExportTarget, chooseExportTarget, revealExport,
      onExportProgress: () => () => undefined
    }
  } });
  params = {
    allMedia: [], audioLevels: {}, backgroundAudioIds: [], masterVolume: 100, project: savedProject, projectScreen: null,
    hasVideoTimeline: true, rangeSelection: null,
    selectedItem: { id: "import", importId: "import", origin: "imported", track: "imported", kind: "video", duration: 10, name: "clip", url: "clip.mp4" },
    setError: vi.fn(), setExportMessage: vi.fn(), speedEffects: [], subtitles: [], textOverlays: [],
    timelineDuration: 10, timelineSegments: [], trimRange: { start: 3, end: 8 },
    beforeExport: vi.fn(async () => savedProject)
  };
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
});
afterEach(async () => { await act(async () => root.unmount()); });

it("exports the whole saved timeline with the YouTube preset by default, even with an imported clip selected", async () => {
  await act(async () => state.exportCurrentVideo());
  expect(exportVideo).toHaveBeenCalledWith(expect.objectContaining({
    source: { kind: "project", projectId: "project" },
    trimStart: 0, trimEnd: 10,
    format: "mp4", resolution: "1080p", frameRate: 60, quality: "best", shape: "wide", thumbnail: true
  }));
});

it("exports only the selection, preferring a timeline marquee over the trim", async () => {
  await act(async () => state.updateExportSettings({ range: "selection" }));
  await act(async () => state.exportCurrentVideo());
  expect(exportVideo).toHaveBeenLastCalledWith(expect.objectContaining({ trimStart: 3, trimEnd: 8 }));

  params.rangeSelection = { start: 1, end: 4, laneIds: [] };
  await act(async () => root.render(createElement(Harness)));
  expect(state.exportRangeFromSelection).toBe(true);
  await act(async () => state.exportCurrentVideo());
  expect(exportVideo).toHaveBeenLastCalledWith(expect.objectContaining({ trimStart: 1, trimEnd: 4 }));
});

it("names the file after the project and the shape, and keeps a picked name as it is", async () => {
  await act(async () => state.openExportDialog());
  expect(getDefaultExportTarget).toHaveBeenCalledWith("Demo");
  await act(async () => state.applyPreset("reels"));
  expect(state.exportFileName).toBe("Demo-vertical.mp4");
  await act(async () => state.exportCurrentVideo());
  expect(exportVideo).toHaveBeenLastCalledWith(expect.objectContaining({
    shape: "tall", outputPath: "C:\\Users\\me\\Videos\\Open Video Craft\\Demo-vertical.mp4"
  }));

  await act(async () => state.changeSaveTarget());
  await act(async () => state.updateExportSettings({ format: "gif" }));
  expect(state.exportFileName).toBe("final cut.gif");
});

it("shows the finished card after a successful export and can reveal the file", async () => {
  exportVideo.mockResolvedValueOnce({ path: "C:\\out\\Demo.mp4", bytesWritten: 2_000_000, subtitlePath: null, thumbnailPath: "C:\\out\\Demo.png" });
  await act(async () => state.openExportDialog());
  await act(async () => state.exportCurrentVideo());
  expect(state.exportDialogOpen).toBe(false);
  expect(state.finishedExport).toEqual(expect.objectContaining({ path: "C:\\out\\Demo.mp4", thumbnailPath: "C:\\out\\Demo.png" }));
  await act(async () => state.revealFinishedExport());
  expect(revealExport).toHaveBeenCalledWith("C:\\out\\Demo.mp4");
});

it("uses the project created by the first save", async () => {
  params.project = null;
  await act(async () => root.render(createElement(Harness)));
  await act(async () => state.exportCurrentVideo());
  expect(exportVideo).toHaveBeenCalledWith(expect.objectContaining({ source: { kind: "project", projectId: "project" } }));
});

it("does not export an older snapshot after saving fails", async () => {
  params.beforeExport = vi.fn(async () => { throw new Error("Disk full"); });
  await act(async () => root.render(createElement(Harness)));
  await act(async () => state.exportCurrentVideo());
  expect(exportVideo).not.toHaveBeenCalled();
  expect(params.setError).toHaveBeenLastCalledWith("Disk full");
});

it("honors cancellation during save and prevents duplicate exports", async () => {
  let finishSave!: (project: ProjectView) => void;
  params.beforeExport = vi.fn(() => new Promise<ProjectView>((resolve) => { finishSave = resolve; }));
  await act(async () => root.render(createElement(Harness)));
  let exporting!: Promise<void>;
  act(() => { exporting = state.exportCurrentVideo(); });
  await act(async () => state.exportCurrentVideo());
  expect(params.beforeExport).toHaveBeenCalledOnce();
  await act(async () => state.cancelExport());
  await act(async () => { finishSave(savedProject); await exporting; });
  expect(exportVideo).not.toHaveBeenCalled();
  expect(state.exporting).toBe(false);
});
