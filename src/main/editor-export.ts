/**
 * Editor "Export video" flow: pick a destination, resolve the source media and
 * per-track gains, run the ffmpeg export, and drop an optional `.srt` sidecar.
 *
 * All app state the flow needs (the project store, the imported-media path
 * cache, and the dialog parent window) is passed in as an explicit context so
 * this module stays decoupled from the main-process globals.
 */
import path from "node:path";
import { promises as fs } from "node:fs";
import type { BrowserWindow } from "electron";
import {
  chooseExportPath as showExportPathDialog,
  type SecurityScopedBookmarkHandler
} from "./file-dialogs";
import { exportVideo, probeMediaDurationMs, writeExportThumbnail } from "./ffmpeg";
import { uniqueExportPath } from "./export-targets";
import { exportEditorProjectToPath, retimeTextOverlaysForSpeed } from "./composition-export";
import type { ProjectStore } from "./project-store";
import type { ExportJobControl } from "./export-jobs";
import {
  SubtitleSidecarExistsError,
  writeSubtitleSidecar,
  writeTemporarySubtitleSidecar
} from "./subtitle-export";
import type { ExportSubtitleMode, ExportVideoRequest, ExportVideoResult } from "../shared/types";

export interface EditorExportContext {
  projectStore: ProjectStore;
  importedMediaCache: Map<string, string>;
  getDialogParentWindow: () => BrowserWindow | null;
  activateSecurityScopedResource?: SecurityScopedBookmarkHandler;
  control?: ExportJobControl;
  /**
   * Turns the dialog's `outputPath` into the path to write, refusing one main
   * cannot vouch for (see ExportTargets). Without it such requests fail.
   */
  resolveOutputPath?: (requested: string, format: ExportVideoRequest["format"]) => Promise<string>;
}

type ExportSource = {
  name: string;
  videoPath: string;
  audioTracks: Array<{ id: string; path: string }>;
  preserveSourceAudio: boolean;
};

type ProjectTimelinePlan = {
  kind: "timeline";
  name: string;
  project: ReturnType<ProjectStore["getProject"]>;
  document: NonNullable<Awaited<ReturnType<ProjectStore["readEditorState"]>>>;
};

type ExportPlan = ProjectTimelinePlan | { kind: "source"; name: string; source: ExportSource };

/**
 * Decide which renderer an export goes through before anything touches disk.
 *
 * The timeline check has to come first. `resolveExportSource` demands a screen
 * recording for a project source, but a project assembled entirely from
 * imported clips has none, so asking it first threw "This project does not have
 * a screen recording to export." and the compositor was never reached.
 */
async function planExport(
  request: ExportVideoRequest,
  context: EditorExportContext
): Promise<ExportPlan> {
  if (request.source.kind === "project") {
    const document = await context.projectStore.readEditorState(request.source.projectId);
    if (document?.state.timelineSegments.some((segment) => segment.track === "video")) {
      const project = context.projectStore.getProject(request.source.projectId);
      return { kind: "timeline", name: project.name, project, document };
    }
  }

  const source = resolveExportSource(request, context);
  return { kind: "source", name: source.name, source };
}

export async function exportEditorVideo(
  request: ExportVideoRequest,
  context: EditorExportContext
): Promise<ExportVideoResult | null> {
  const plan = await planExport(request, context);
  let outputPath: string | null;
  if (request.outputPath !== undefined) {
    if (!context.resolveOutputPath) throw new Error("Pick where to save the export again.");
    outputPath = await context.resolveOutputPath(request.outputPath, request.format);
  } else {
    outputPath = await showExportPathDialog(context.getDialogParentWindow(), {
      format: request.format,
      name: plan.name
    }, context.activateSecurityScopedResource);
  }

  if (!outputPath) {
    return null;
  }

  try {
    const result = plan.kind === "timeline"
      ? await exportProjectTimelineToPath(request, context, plan, outputPath)
      : await exportEditorVideoToPath(request, context, plan.source, outputPath);
    if (request.thumbnail && request.format !== "mp3") {
      context.control?.onProgress(100, "Saving thumbnail…");
      result.thumbnailPath = await saveThumbnail(result.path);
    }
    context.control?.onProgress(100, "Export complete.");
    return result;
  } catch (error) {
    // Sidecar creation is exclusive and happens before rendering or encoding.
    // If it reports a collision, FFmpeg has not touched the selected video path;
    // deleting it here could erase an existing export the user chose to replace.
    if (!(error instanceof SubtitleSidecarExistsError)) {
      await fs.rm(outputPath, { force: true }).catch(() => undefined);
    }
    throw error;
  }
}

/**
 * A PNG from the middle of the finished export, next to it. A thumbnail is a
 * bonus: failing to make one leaves the export itself intact.
 */
async function saveThumbnail(exportPath: string): Promise<string | null> {
  try {
    const extension = path.extname(exportPath);
    const pngPath = await uniqueExportPath(`${exportPath.slice(0, exportPath.length - extension.length)}.png`);
    const durationMs = await probeMediaDurationMs(exportPath);
    await writeExportThumbnail(exportPath, pngPath, durationMs ? durationMs / 2000 : 0);
    return pngPath;
  } catch {
    return null;
  }
}

/**
 * Audio has no picture to burn captions into, so "burn in" means none there;
 * GIFs and audio can't carry subtitle tracks, so those become .srt files.
 */
export function getEffectiveSubtitleMode(request: Pick<ExportVideoRequest, "format" | "subtitleMode">): ExportSubtitleMode {
  const mode = request.subtitleMode ?? "burn-in";
  if (request.format === "mp3" && mode === "burn-in") return "none";
  if ((request.format === "mp3" || request.format === "gif") && mode === "tracks") return "sidecar";
  return mode;
}

function exportProjectTimelineToPath(
  request: ExportVideoRequest,
  context: EditorExportContext,
  plan: ProjectTimelinePlan,
  outputPath: string
): Promise<ExportVideoResult> {
  return exportEditorProjectToPath({
    rootPath: plan.project.rootPath,
    project: plan.project,
    document: plan.document,
    outputPath,
    format: request.format,
    resolution: request.resolution,
    frameRate: request.frameRate,
    quality: request.quality,
    shape: request.shape,
    subtitleMode: getEffectiveSubtitleMode(request),
    subtitleLanguage: request.subtitleLanguage,
    trimStart: request.trimStart,
    trimEnd: request.trimEnd,
    chapters: request.chapters,
    chaptersText: request.chaptersText,
    control: context.control
  });
}

async function exportEditorVideoToPath(
  request: ExportVideoRequest,
  context: EditorExportContext,
  source: ExportSource,
  outputPath: string
): Promise<ExportVideoResult> {
  // An imported video has one subtitle track and no translations: tracks become a file.
  const requestedMode = getEffectiveSubtitleMode(request);
  const subtitleMode = requestedMode === "tracks" ? "sidecar" : requestedMode;
  const trimStart = Math.max(0, request.trimStart);
  const trimEnd =
    request.trimEnd && request.trimEnd > request.trimStart ? request.trimEnd : null;
  // FFmpeg seeks the input to trimStart, so t=0 in the output is trimStart on
  // the timeline. Rebase the overlays onto that clock and drop the ones the
  // trim excludes. This path applies no speed effects, hence the empty list.
  const textOverlays = retimeTextOverlaysForSpeed(
    request.textOverlays ?? [],
    [],
    trimStart,
    trimEnd ?? Number.POSITIVE_INFINITY
  );
  const temporarySubtitles = subtitleMode === "burn-in"
    ? await writeTemporarySubtitleSidecar(request)
    : null;
  const subtitlePath = subtitleMode === "sidecar"
    ? await writeSubtitleSidecar(outputPath, request)
    : null;
  let bytesWritten: number;
  let exportCompleted = false;

  try {
    bytesWritten = await exportVideo({
      videoPath: source.videoPath,
      audioTracks: [
        ...source.audioTracks.map((track) => ({
          path: track.path,
          volume: request.volume * getRequestedAudioGain(request, track.id)
        })),
        ...request.backgroundAudioImportIds.map((id) => ({
          path: resolveImportedMediaPath(id, context),
          volume: request.volume * getRequestedAudioGain(request, id)
        }))
      ],
      outputPath,
      format: request.format,
      resolution: request.resolution,
      frameRate: request.frameRate,
      quality: request.quality,
      shape: request.shape,
      trimStart,
      trimEnd,
      sourceAudioVolume: request.volume,
      preserveSourceAudio: source.preserveSourceAudio,
      subtitlePath: subtitleMode === "burn-in" ? temporarySubtitles?.path ?? null : null,
      textOverlays
    }, context.control);
    exportCompleted = true;
  } finally {
    await temporarySubtitles?.cleanup().catch(() => undefined);
    if (subtitlePath && !exportCompleted) {
      await fs.rm(subtitlePath, { force: true }).catch(() => undefined);
    }
  }

  return {
    path: outputPath,
    bytesWritten,
    subtitlePath: subtitleMode === "sidecar" ? subtitlePath : null
  };
}

function resolveExportSource(
  request: ExportVideoRequest,
  context: EditorExportContext
): ExportSource {
  if (request.source.kind === "import") {
    return {
      name: path.basename(resolveImportedMediaPath(request.source.importId, context)),
      videoPath: resolveImportedMediaPath(request.source.importId, context),
      audioTracks: [],
      preserveSourceAudio: true
    };
  }

  const { projectStore } = context;
  const project = projectStore.getProject(request.source.projectId);
  const screenPath = projectStore.getMediaPath(request.source.projectId, "screen");

  if (!screenPath) {
    throw new Error("This project does not have a screen recording to export.");
  }

  const micPath =
    projectStore.getMediaPath(request.source.projectId, "micWav") ??
    projectStore.getMediaPath(request.source.projectId, "micWebm");
  const systemPath =
    projectStore.getMediaPath(request.source.projectId, "systemWav") ??
    projectStore.getMediaPath(request.source.projectId, "systemWebm");

  return {
    name: project.name,
    videoPath: screenPath,
    audioTracks: [
      ...(micPath ? [{ id: `${project.id}:audio`, path: micPath }] : []),
      ...(systemPath ? [{ id: `${project.id}:system-audio`, path: systemPath }] : [])
    ],
    preserveSourceAudio: false
  };
}

function getRequestedAudioGain(request: ExportVideoRequest, itemId: string): number {
  const level = request.audioLevels[itemId];
  if (level?.muted) {
    return 0;
  }
  return Math.max(0, (level?.volume ?? 100) / 100);
}

function resolveImportedMediaPath(importId: string, context: EditorExportContext): string {
  const filePath = context.importedMediaCache.get(importId);

  if (!filePath) {
    throw new Error("Imported media is no longer available in this editing session.");
  }

  return filePath;
}
