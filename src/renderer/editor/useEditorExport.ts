/**
 * Export dialog state and the renderer side of export requests.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  Dispatch,
  SetStateAction
} from "react";
import type {
  ExportProgress,
  ExportSaveTarget,
  ExportShape,
  ExportVideoRequest,
  ExportVideoResult,
  ProjectView
} from "../../shared/types";
import type { TextOverlay } from "../../shared/editor-domain";
import type { EditorMediaItem, TimelineRangeSelection, TimelineSegment } from "./types";
import type { SubtitleSegment } from "./types";
import {
  exportFileStem,
  getExportShapes,
  shapeFileName,
  exportPresets,
  joinExportPath,
  loadExportSettings,
  outputDurationFor,
  saveExportSettings
} from "./export-settings";
import type { ExportPresetId, ExportSettings } from "./export-settings";

type UseEditorExportParams = {
  allMedia: EditorMediaItem[];
  audioLevels: Record<string, { volume: number; muted: boolean }>;
  backgroundAudioIds: string[];
  masterVolume: number;
  project: ProjectView | null;
  projectScreen: EditorMediaItem | null;
  hasVideoTimeline: boolean;
  rangeSelection: TimelineRangeSelection | null;
  selectedItem: EditorMediaItem | null;
  setError: Dispatch<SetStateAction<string | null>>;
  setExportMessage: Dispatch<SetStateAction<string | null>>;
  speedEffects: Array<{ start: number; end: number; rate: number }>;
  subtitles: SubtitleSegment[];
  /** The translated language to burn in; null for the original. */
  subtitleLanguage?: string | null;
  textOverlays: TextOverlay[];
  timelineDuration: number;
  timelineSegments: TimelineSegment[];
  trimRange: { start: number; end: number };
  beforeExport: () => Promise<ProjectView | null>;
  /** The project's canvas shape: the dialog starts on it when it isn't 16:9. */
  canvasShape?: ExportShape;
};

/** A finished export, for the "Export finished" card. */
export interface FinishedExport {
  path: string;
  bytesWritten: number;
  subtitlesBurnedIn: boolean;
  thumbnailPath: string | null;
  chaptersPath?: string | null;
  /** Other shapes written in the same go. */
  alsoSaved?: string[];
}

/** What the exporting card shows while FFmpeg runs. */
export interface ExportRun {
  settings: ExportSettings;
  fileName: string;
  outputDuration: number;
  startedAt: number;
}

export function useEditorExport(params: UseEditorExportParams) {
  const {
    audioLevels,
    backgroundAudioIds,
    masterVolume,
    project,
    projectScreen,
    selectedItem,
    setError,
    setExportMessage,
    subtitles,
    textOverlays,
    timelineSegments
  } = params;
  const [settings, setSettings] = useState<ExportSettings>(() => loadExportSettings());
  const [saveTarget, setSaveTarget] = useState<ExportSaveTarget | null>(null);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [exportRun, setExportRun] = useState<ExportRun | null>(null);
  const [finishedExport, setFinishedExport] = useState<FinishedExport | null>(null);
  const activeExportJobIdRef = useRef<string | null>(null);
  const cancelledExportJobIdRef = useRef<string | null>(null);

  useEffect(() => window.openVideoCraft.editor.onExportProgress((progress) => {
    if (progress.jobId === activeExportJobIdRef.current) setExportProgress(progress);
  }), []);

  useEffect(() => saveExportSettings(settings), [settings]);

  function getExportSource(savedProject = project): ExportVideoRequest["source"] | null {
    // A project whose timeline holds video must render through the compositor:
    // it is the only path that lays out every clip. This outranks the selected
    // clip below, which renders that one file alone — with a clip selected, an
    // edit built from several imports silently exported just the selected one.
    if (savedProject && params.hasVideoTimeline) {
      return { kind: "project", projectId: savedProject.id };
    }

    if (selectedItem?.origin === "imported" && selectedItem.kind === "video") {
      return {
        kind: "import",
        importId: selectedItem.importId ?? selectedItem.id
      };
    }

    if (project && projectScreen) {
      return {
        kind: "project",
        projectId: project.id
      };
    }

    return null;
  }

  const source = getExportSource();
  // A video timeline always exports through the project, even before its first
  // save creates one; only a lone imported clip exports by itself.
  const importOnly = !params.hasVideoTimeline && source?.kind === "import";
  const sourceName = importOnly
    ? (selectedItem?.name ?? "video").replace(/\.[^.]+$/, "")
    : project?.name ?? "video";

  /** The timeline span each range choice exports, or null when there is no selection. */
  const ranges = useMemo(() => {
    const total = importOnly ? Math.max(0, selectedItem?.duration ?? 0) : Math.max(0, params.timelineDuration);
    const whole = { start: 0, end: total };
    const marquee = params.rangeSelection && !params.rangeSelection.dragging &&
      params.rangeSelection.end - params.rangeSelection.start >= 0.1
      ? { start: params.rangeSelection.start, end: Math.min(total, params.rangeSelection.end) }
      : null;
    const trimmed = params.trimRange.end > params.trimRange.start + 0.1 &&
      (params.trimRange.start > 0.05 || params.trimRange.end < total - 0.05)
      ? params.trimRange
      : null;
    return { whole, selection: importOnly ? null : marquee ?? trimmed, fromMarquee: Boolean(marquee) };
  }, [importOnly, selectedItem?.duration, params.timelineDuration, params.rangeSelection, params.trimRange]);

  const effectiveRange = settings.range === "selection" && ranges.selection ? "selection" : "all";
  const activeRange = effectiveRange === "selection" && ranges.selection ? ranges.selection : ranges.whole;
  const outputDuration = importOnly
    ? activeRange.end - activeRange.start
    : outputDurationFor(activeRange, params.speedEffects);
  const effectiveSettings: ExportSettings = { ...settings, range: effectiveRange };
  const stem = saveTarget ? exportFileStem(saveTarget.stem, effectiveSettings, saveTarget.chosen) : null;
  const fileName = stem ? `${stem}.${settings.format}` : `${sourceName}.${settings.format}`;

  function openExportDialog() {
    setFinishedExport(null);
    setExportDialogOpen(true);
    // A vertical or square project starts on its own shape.
    const canvasShape = params.canvasShape ?? "wide";
    if (canvasShape !== "wide" && settings.shape === "wide" && settings.alsoShapes.length === 0) {
      updateSettings({ shape: canvasShape });
    }
    // Each opening starts from the default folder unless the user already
    // picked a place this session.
    if (!saveTarget?.chosen) {
      void window.openVideoCraft.editor.getDefaultExportTarget(sourceName)
        .then(setSaveTarget)
        .catch(() => setSaveTarget(null));
    }
  }

  function closeExportDialog() {
    if (!exporting) {
      setExportDialogOpen(false);
    }
  }

  function updateSettings(patch: Partial<ExportSettings>) {
    setSettings((current) => ({ ...current, ...patch }));
  }

  function applyPreset(preset: ExportPresetId) {
    if (preset === "custom") return;
    updateSettings(exportPresets[preset]);
  }

  async function changeSaveTarget() {
    try {
      const chosen = await window.openVideoCraft.editor.chooseExportTarget({
        name: stem ?? sourceName,
        format: settings.format,
        directory: saveTarget?.directory
      });
      if (chosen) setSaveTarget(chosen);
    } catch (chooseError) {
      setError(chooseError instanceof Error ? chooseError.message : String(chooseError));
    }
  }

  async function exportCurrentVideo() {
    if (activeExportJobIdRef.current) return;

    if (!source && !params.hasVideoTimeline) {
      setError("Select a video clip before exporting.");
      return;
    }

    setError(null);
    setExportMessage(null);
    setFinishedExport(null);
    setExporting(true);
    // One file per picked shape; without a known folder only the main one.
    const shapes = saveTarget ? getExportShapes(effectiveSettings) : [effectiveSettings.shape];
    const names = shapes.map((shape) => saveTarget ? shapeFileName(saveTarget.stem, effectiveSettings, shape, saveTarget.chosen) : fileName);
    let jobId = crypto.randomUUID();
    activeExportJobIdRef.current = jobId;
    setExportRun({ settings: effectiveSettings, fileName: names[0], outputDuration, startedAt: Date.now() });
    setExportProgress({ jobId, percent: 0, message: "Preparing export…" });

    try {
      const savedProject = await params.beforeExport();
      const savedSource = getExportSource(savedProject);
      if (!savedSource) throw new Error("Add a video clip to the timeline before exporting.");
      if (cancelledExportJobIdRef.current === jobId) return;
      const range = effectiveRange === "selection" && ranges.selection ? ranges.selection : null;
      let first: ExportVideoResult | null = null;
      const alsoSaved: string[] = [];
      for (const [index, shape] of shapes.entries()) {
        if (index > 0) {
          jobId = crypto.randomUUID();
          activeExportJobIdRef.current = jobId;
          setExportRun({ settings: { ...effectiveSettings, shape }, fileName: names[index], outputDuration, startedAt: Date.now() });
          setExportProgress({ jobId, percent: 0, message: `File ${index + 1} of ${shapes.length}…` });
        }
        const result: ExportVideoResult | null = await window.openVideoCraft.editor.exportVideo({
          jobId,
          source: savedSource,
          format: settings.format,
          resolution: settings.resolution,
          frameRate: settings.frameRate,
          quality: settings.quality,
          shape,
          thumbnail: index === 0 && settings.format !== "mp3" && settings.thumbnail,
          chapters: settings.chapters,
          chaptersText: index === 0 && settings.chaptersText,
          outputPath: saveTarget ? joinExportPath(saveTarget.directory, names[index]) : undefined,
          // "Whole video" names its end explicitly: a null end would fall back to
          // the project's saved trim range.
          trimStart: savedSource.kind === "import" ? 0 : range?.start ?? 0,
          trimEnd: savedSource.kind === "import" ? null : range?.end ?? ranges.whole.end,
          volume: masterVolume / 100,
          audioLevels,
          backgroundAudioImportIds: backgroundAudioIds,
          subtitles: subtitles.map(({ start, end, text }) => ({ start, end, text })),
          subtitleMode: settings.subtitleMode,
          subtitleLanguage: params.subtitleLanguage ?? null,
          // The project export path reads overlays from the saved document; the
          // import path has no document, so they travel with the request.
          textOverlays
        });
        if (!result || cancelledExportJobIdRef.current === jobId) break;
        if (index === 0) first = result;
        else alsoSaved.push(result.path);
      }

      if (first) {
        setFinishedExport({
          path: first.path,
          bytesWritten: first.bytesWritten,
          subtitlesBurnedIn: settings.format !== "mp3" && settings.subtitleMode === "burn-in" && subtitles.length > 0,
          thumbnailPath: first.thumbnailPath ?? null,
          chaptersPath: first.chaptersPath ?? null,
          alsoSaved
        });
        setExportDialogOpen(false);
      }
    } catch (exportError) {
      if (cancelledExportJobIdRef.current !== jobId) {
        setError(exportError instanceof Error ? exportError.message : String(exportError));
      }
    } finally {
      setExporting(false);
      activeExportJobIdRef.current = null;
      setExportProgress(null);
      setExportRun(null);
    }
  }

  async function cancelExport() {
    const jobId = activeExportJobIdRef.current;
    if (!jobId) return;
    cancelledExportJobIdRef.current = jobId;
    setExportProgress((current) => current ? { ...current, message: "Cancelling export…" } : current);
    await window.openVideoCraft.editor.cancelExport(jobId);
  }

  /** The source frame on screen at a moment of the output, for the exporting card. */
  function previewFrameAt(outputSeconds: number): { url: string; time: number } | null {
    if (importOnly) {
      return selectedItem ? { url: selectedItem.url, time: outputSeconds } : null;
    }
    const timelineTime = activeRange.start + outputSeconds;
    const segment = timelineSegments.find((candidate) =>
      candidate.track === "video" && candidate.start <= timelineTime && candidate.end > timelineTime
    );
    const item = segment ? params.allMedia.find((candidate) => candidate.id === segment.itemId) : null;
    if (!segment || !item || item.kind !== "video") return null;
    return { url: item.url, time: segment.sourceStart + (timelineTime - segment.start) };
  }

  return {
    applyPreset,
    canExport: params.hasVideoTimeline || Boolean(source),
    cancelExport,
    changeSaveTarget,
    closeExportDialog,
    dismissFinishedExport: () => setFinishedExport(null),
    exportCurrentVideo,
    exportDialogOpen,
    exportFileName: fileName,
    exportFolder: saveTarget?.directory ?? null,
    exportOutputDuration: outputDuration,
    exportProgress,
    exportRange: activeRange,
    exportRangeFromSelection: ranges.fromMarquee,
    exportRun,
    exportSelectionAvailable: Boolean(ranges.selection),
    exportSettings: effectiveSettings,
    exporting,
    finishedExport,
    hasSubtitles: subtitles.length > 0,
    openExportDialog,
    previewFrameAt,
    revealFinishedExport: () => {
      if (finishedExport) void window.openVideoCraft.editor.revealExport(finishedExport.path);
    },
    updateExportSettings: updateSettings
  };
}
