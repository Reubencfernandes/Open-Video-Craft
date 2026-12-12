#!/usr/bin/env node
import path from "node:path";
import { resolveContainedProjectPath } from "../main/project-containment";
import { promises as fs } from "node:fs";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { applyAgentEdit, readEditorDocument, undoAgentEdit } from "../main/editor-document-store";
import { exportEditorProjectToPath } from "../main/composition-export";
import { slugify } from "../main/project-paths";
import {
  getProjectAnalysisJob,
  readCachedAnalysis,
  readContactSheet,
  startProjectAnalysis
} from "../main/editor-analysis";
import { describePointerEvents, describeTranscript, getEditorDuration, getScreenItemId } from "../shared/editor-domain";
import { readPointerRecording } from "../main/pointer-recorder";
import type { EditorEditOperation } from "../shared/editor-domain";
import { operationSchema as sharedOperationSchema } from "../shared/editor-domain/operation-schema";
import { listCatalogProjects, resolveCatalogProject } from "./project-catalog";

const { version: serverVersion } = require("../../package.json") as { version: string };
const configuredUserDataPath = readArgument("--user-data") ?? process.env.OVC_USER_DATA;
if (!configuredUserDataPath) throw new Error("Open Video Craft MCP requires --user-data <directory>.");
const userDataPath: string = configuredUserDataPath;

const server = new McpServer(
  { name: "open-video-craft", version: serverVersion },
  { instructions: "Inspect the project and run local analysis before making content-aware edits. Apply only the action categories explicitly requested by the user; never add generic cleanup, zoom, speed, captions, audio changes, or transitions unless requested. Pass the current revision and one coherent plan. Preserve everything outside the user's stated intent." }
);

const projectIdSchema = z.string().min(1).max(128).optional().describe("Project ID. Omit to use the open or most recent project.");

server.registerResource("projects", "ovc://projects", {
  title: "Open Video Craft projects", mimeType: "application/json"
}, async (uri) => ({ contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(await projectListPayload(), null, 2) }] }));

server.registerResource("project-timeline", new ResourceTemplate("ovc://projects/{projectId}/timeline", { list: undefined }), {
  title: "Open Video Craft timeline", mimeType: "application/json"
}, async (uri, variables) => ({ contents: [{
  uri: uri.href, mimeType: "application/json",
  text: JSON.stringify(await inspectPayload(String(variables.projectId)), null, 2)
}] }));

server.registerResource("project-analysis", new ResourceTemplate("ovc://projects/{projectId}/analysis", { list: undefined }), {
  title: "Open Video Craft analysis", mimeType: "application/json"
}, async (uri, variables) => {
  const project = await resolveCatalogProject(userDataPath, String(variables.projectId));
  const analysis = await readCachedAnalysis(project.rootPath);
  return { contents: [{
    uri: uri.href,
    mimeType: "application/json",
    text: JSON.stringify(analysis ?? { status: "not-started" }, null, 2)
  }] };
});

server.registerResource("analysis-contact-sheet", new ResourceTemplate("ovc://projects/{projectId}/analysis/contact-sheet/{page}", { list: undefined }), {
  title: "Open Video Craft analysis contact sheet", mimeType: "image/jpeg"
}, async (uri, variables) => {
  const project = await resolveCatalogProject(userDataPath, String(variables.projectId));
  const page = Number(variables.page);
  if (!Number.isInteger(page) || page < 0) throw new Error("Invalid contact-sheet page.");
  const data = await readContactSheet(project.rootPath, page);
  return { contents: [{ uri: uri.href, mimeType: "image/jpeg", blob: data.toString("base64") }] };
});

server.registerTool("list_projects", {
  title: "List Open Video Craft projects",
  description: "List projects the user has explicitly opened in Open Video Craft.",
  inputSchema: {}, annotations: { readOnlyHint: true, destructiveHint: false }
}, async () => success(await projectListPayload()));

server.registerTool("inspect_project", {
  title: "Inspect video project",
  description: "Read the complete saved editor state, media inventory, revision, and export capabilities.",
  inputSchema: { projectId: projectIdSchema }, annotations: { readOnlyHint: true, destructiveHint: false }
}, async ({ projectId }) => success(await inspectPayload(projectId)));

server.registerTool("get_transcript", {
  title: "Read the transcript",
  description: "Read the recording as sentences of words, with timeline times, for cut_words and restore_words. Cut words are listed with cut: true and no time. Needs subtitles; a sentence id is its subtitle line's id.",
  inputSchema: { projectId: projectIdSchema }, annotations: { readOnlyHint: true, destructiveHint: false }
}, async ({ projectId }) => {
  try {
    const record = await resolveCatalogProject(userDataPath, projectId);
    const document = await readEditorDocument(record.rootPath);
    if (!document) throw new Error("The project has no saved editor timeline.");
    return success({ revision: document.revision, ...describeTranscript(document.state) });
  } catch (error) { return failure(error); }
});

server.registerTool("get_pointer_events", {
  title: "Read recorded clicks and shortcuts",
  description: "Read the clicks and key combos recorded with the screen, in timeline seconds, with click positions in percent of the screen video. Use it before zoom_on_clicks or set_cursor. Older recordings have no pointer data; without the input helper only positions were recorded.",
  inputSchema: { projectId: projectIdSchema }, annotations: { readOnlyHint: true, destructiveHint: false }
}, async ({ projectId }) => {
  try {
    const record = await resolveCatalogProject(userDataPath, projectId);
    const document = await readEditorDocument(record.rootPath);
    if (!document) throw new Error("The project has no saved editor timeline.");
    const recording = await readPointerRecording(record.rootPath);
    return success({
      revision: document.revision,
      cursor: document.state.cursor ?? null,
      ...describePointerEvents(document.state, recording, getScreenItemId(record.project.id))
    });
  } catch (error) { return failure(error); }
});

server.registerTool("start_analysis", {
  title: "Analyze video locally",
  description: "Start background local Whisper transcription, silence detection, and contact-sheet generation. Returns immediately with a job ID.",
  inputSchema: { projectId: projectIdSchema, thumbnailIntervalSeconds: z.number().int().min(5).max(120).optional() },
  annotations: { readOnlyHint: true, destructiveHint: false }
}, async ({ projectId, thumbnailIntervalSeconds }) => {
  try {
    const project = await resolveCatalogProject(userDataPath, projectId);
    const editor = await readEditorDocument(project.rootPath);
    const job = await startProjectAnalysis({ rootPath: project.rootPath, project: project.project, editor, thumbnailIntervalSeconds });
    return success(job as unknown as Record<string, unknown>);
  } catch (error) { return failure(error); }
});

server.registerTool("get_analysis", {
  title: "Get video analysis",
  description: "Poll a background analysis job or return the latest cached analysis for a project.",
  inputSchema: { projectId: projectIdSchema, jobId: z.string().optional() },
  annotations: { readOnlyHint: true, destructiveHint: false }
}, async ({ projectId, jobId }) => {
  try {
    if (jobId) {
      const job = getProjectAnalysisJob(jobId);
      if (!job) throw new Error(`Unknown analysis job "${jobId}".`);
      return success(job as unknown as Record<string, unknown>);
    }
    const project = await resolveCatalogProject(userDataPath, projectId);
    const result = await readCachedAnalysis(project.rootPath);
    return success((result ?? { status: "not-started" }) as unknown as Record<string, unknown>);
  } catch (error) { return failure(error); }
});

const operationSchema = sharedOperationSchema;

const editActionValues = [
  "remove_content", "restructure", "audio", "zoom", "speed",
  "transitions", "subtitles", "text", "layout", "background", "camera",
  "screen", "media", "music", "view", "export_range", "markers", "brand", "hide", "shapes", "audio_cleanup", "color", "cursor", "keyframes", "tracks"
] as const;
type EditAction = typeof editActionValues[number];
const editActionSchema = z.enum(editActionValues);
const editingBasisSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("analysis-guided"),
    analysisFingerprint: z.string().min(8).max(128)
      .describe("Fingerprint returned by get_analysis for the analysis used to choose edit timings.")
  }),
  z.object({
    mode: z.literal("direct"),
    reason: z.string().min(3).max(300)
      .describe("Why analysis is unnecessary, such as explicit timestamps supplied by the user.")
  })
]);

server.registerTool("apply_edit_plan", {
  title: "Apply video edit plan",
  description: "Atomically apply only the edits requested by the user across timeline, audio, layout, background, camera, screen, text, subtitles, view controls, media import, Lyria music generation, and export range. Content-aware plans must reference the cached analysis they used. set_voice_cleanup {noise?, noiseAmount? 0-100, loudness?, target? -14|-16|-23 LUFS, segmentId?} removes background noise and evens out loudness for the voice (with segmentId, noise/loudness for that one clip only); set_music_ducking {enabled?, amount? 3-24 dB} lowers background music while someone talks. set_color {segmentId?, look?: none|clean|warm|cool|mono|punchy, brightness?, contrast?, saturation?, temperature? (-100..100, negative cooler), vignette? 0..100, lut? (imported .cube id) | null, reset?} colours video clips: the whole video, or one clip with segmentId (a clip's colour wins over the whole video's); look sets all five values, which the others then adjust. cut_words {cuts: [{sentenceId, fromWord?, toWord?}]} cuts sentences or words (0-based, inclusive) from the recording by transcript, as ripple cuts that keep video and mic in sync (read the ids with get_transcript first); restore_words {sentenceIds?} brings cut words back (all of them when sentenceIds is left out). translate_subtitles {language (code like es, de, hi, ja, pt-BR), name?, lines: [{id, text}] (at most 200 per call; calls add up)} adds subtitles in another language on the original timing: translate every line of editorState.subtitles yourself, keep each line's id, keep lines under 42 characters where you can (they wrap when burned in), and never merge or split lines; remove_subtitle_language {language}; set_subtitle_preferences {shownLanguage} picks the language the preview shows and export burns in (null for the original). set_shape_overlay {shape: {id, kind: arrow|box|highlight|step|callout|spotlight, start, end, x, y, width, height, color #rrggbb, lineWidth 1-24 (px at 1080p), animation: none|draw|pop, text? (callout)}} draws over the video in percent of the frame; an arrow runs from x, y to x + width, y + height (width/height may be negative), steps number themselves in time order, spotlight darkens everything outside its box; remove_shape_overlay {id}. add_redaction {redaction: {id, label, start, end, x, y, width, height, style: blur|pixelate|solid, strength 1-100, follow}} hides an area of the screen recording (box in percent of the video picture; solid is safest for keys and passwords); update_redaction {id, changes}; remove_redaction {id}. apply_brand_kit {parts?: watermark|intro|outro|lower_third} adds the user's saved brand kit in the open editor. set_watermark {importId, corner, opacity, size} pins an imported image to a corner of the whole video (importId null removes it). set_marker {marker: {id, time, title, chapter}}, remove_marker {id} and set_chapters {chapters: [{time, title}]} manage timeline markers and chapters; set_chapters replaces the chapters and must meet YouTube's rules (first at 0, at least 3, each 10 s or longer). remove_pauses {minDuration, padding?} and remove_filler_words {words: um/uh/like/you-know/so} cut pauses and filler words as ripple cuts that keep video and mic in sync; put remove_pauses before other timeline edits. set_cursor {clickEffect?: ripple|ring|off, clickColor? #rrggbb, showShortcuts?} shows recorded clicks as a pulse and recorded key combos as a pill at the bottom; zoom_on_clicks {depth: 1.5|2|2.5} adds Zoom segments (ids click-zoom-N) that follow the recorded clicks, replacing earlier click zooms and leaving hand-placed zooms alone (read get_pointer_events first; remove one with remove_zoom). set_canvas_shape {shape: wide|tall|square|portrait} picks the video's frame (16:9, 9:16, 1:1, 4:5); each non-16:9 shape keeps its own layout. set_screen_crop {shape?, screen?: fit|follow|crop, x? 0-100, camera?: bubble|band|hidden, smoothing? 0-3 s, points?: [{time, x}]} sets that layout: fit shows the whole picture over a blurred fill, crop fills the frame with a window centred at x percent of the 16:9 picture (or moving between points), follow plans the points from the recorded pointer so the crop keeps the cursor in view. set_keyframes {target: camera | text:<overlay id>, keyframes: [{property: x|y|scale|opacity, time, value, easing?: linear|smooth|overshoot|hold}], replace?} animates the camera or a text overlay: x and y are its centre in percent of the frame (-50..150 so it can slide in), scale multiplies its size (0.1..5), opacity 0..1; each keyframe's easing shapes the move to the next one; replace clears that target's other keyframes for those properties first. remove_keyframes {target, property?, times?} removes them. The export draws the layout as the preview does (background, screen frame, camera) and animates both; camera x, y and scale apply in bubble layouts, opacity in every layout. Video tracks: Video 1 is the main video; clips on Video 2 and above are drawn over it (the highest track in front), each in a box. add_video_track adds the next track. move_clip_to_track {segmentId | itemId, track, start?, end?, sourceStart?} moves a clip between Video 1 and the tracks above, or adds a new clip of an imported item (itemId from inspect_project) to a track; a new clip without end lasts 5 s until the editor knows the media's length. set_clip_placement {segmentId, corner?: top-left|top-right|bottom-left|bottom-right, size?: small|medium|large, x?, y?, width?, height? (box centre and size in percent of the frame), fit?: cover|contain, shape?: square|rounded|circle, border?, entrance?: cut|slide|grow} places a clip on Video 2 or above; side-by-side and stacked cover the right or bottom half of the frame and leave Video 1 where it is. set_video_track {track, hidden?, locked?} hides or locks Video 2 and above. Clips above Video 1 are silent. Creates one undo checkpoint.",
  inputSchema: {
    projectId: projectIdSchema,
    baseRevision: z.number().int().nonnegative(),
    userRequest: z.string().min(1).max(1_000)
      .describe("The user's actual editing instruction. Do not broaden or reinterpret it as permission for unrelated cleanup."),
    requestedActions: z.array(editActionSchema).min(1).max(editActionValues.length)
      .describe("Exact action categories used by this plan; extra categories are rejected."),
    editingBasis: editingBasisSchema,
    summary: z.string().min(1).max(500),
    operations: z.array(operationSchema).min(1).max(200)
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false }
}, async ({ projectId, baseRevision, userRequest, requestedActions, editingBasis, summary, operations }) => {
  try {
    const project = await resolveCatalogProject(userDataPath, projectId);
    const typedOperations = operations as EditorEditOperation[];
    await validateEditScope({
      rootPath: project.rootPath,
      userRequest,
      requestedActions: requestedActions as EditAction[],
      editingBasis,
      operations: typedOperations
    });
    const result = await applyAgentEdit({
      rootPath: project.rootPath, baseRevision, summary,
      operations: typedOperations
    });
    return success({
      projectId: project.project.id,
      revision: result.document.revision,
      editId: result.editId,
      userRequest,
      appliedActions: requestedActions,
      editingBasis,
      summary,
      previousDuration: result.edit.previousDuration,
      duration: result.edit.duration,
      affectedClipIds: result.edit.affectedClipIds,
      warnings: result.edit.warnings
    });
  } catch (error) { return failure(error); }
});

server.registerTool("undo_agent_edit", {
  title: "Undo AI video edit",
  description: "Restore the checkpoint for the current AI edit. Refuses when a newer revision exists.",
  inputSchema: { projectId: projectIdSchema, baseRevision: z.number().int().nonnegative(), editId: z.string().uuid() },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false }
}, async ({ projectId, baseRevision, editId }) => {
  try {
    const project = await resolveCatalogProject(userDataPath, projectId);
    const document = await undoAgentEdit({ rootPath: project.rootPath, baseRevision, editId });
    return success({ projectId: project.project.id, revision: document.revision, undoneEditId: editId });
  } catch (error) { return failure(error); }
});

server.registerTool("export_project", {
  title: "Export edited video",
  description: "Render a saved editor revision to the project's exports directory, including cuts, sequence, transitions, zoom, speed, synchronized audio, and clean subtitles. format gif renders a silent 480 px, 15 fps loop; mp3 renders the sound only.",
  inputSchema: {
    projectId: projectIdSchema,
    expectedRevision: z.number().int().nonnegative(),
    format: z.enum(["mp4", "webm", "mov", "gif", "mp3"]).default("mp4"),
    resolution: z.enum(["source", "720p", "1080p", "1440p", "2160p"]).default("1080p"),
    frameRate: z.union([z.literal(30), z.literal(60)]).optional(),
    quality: z.enum(["small", "balanced", "best"]).optional(),
    shape: z.enum(["wide", "tall", "square", "portrait"]).optional().describe("wide 16:9, tall 9:16, square 1:1 or portrait 4:5; a non-16:9 shape uses that shape's layout (set_screen_crop)"),
    subtitleMode: z.enum(["burn-in", "sidecar", "tracks", "none"]).default("burn-in")
      .describe("burn-in draws one language onto the picture; sidecar saves an .srt per language; tracks puts every language into the file as switchable subtitles (MP4, MOV, WebM)"),
    subtitleLanguage: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/).nullable().optional()
      .describe("The translated language to burn in; null for the original. Defaults to the one the preview shows."),
    chapters: z.boolean().default(true).describe("Write the project's chapters into MP4, MOV and WebM files."),
    chaptersText: z.boolean().default(false).describe("Also save the YouTube chapter list next to the export.")
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
}, async ({ projectId, expectedRevision, format, resolution, frameRate, quality, shape, subtitleMode, subtitleLanguage, chapters, chaptersText }) => {
  try {
    const record = await resolveCatalogProject(userDataPath, projectId);
    const document = await readEditorDocument(record.rootPath);
    if (!document) throw new Error("The project has no saved editor timeline.");
    if (document.revision !== expectedRevision) throw new Error(`Editor revision changed from ${expectedRevision} to ${document.revision}. Inspect before exporting.`);
    const outputDirectory = resolveContainedProjectPath(record.rootPath, "exports");
    await fs.mkdir(outputDirectory, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const outputPath = path.join(outputDirectory, `${slugify(record.project.name) || "video"}-${stamp}.${format}`);
    const result = await exportEditorProjectToPath({
      rootPath: record.rootPath, project: record.project, document, outputPath,
      format, resolution, frameRate, quality, shape, subtitleMode, subtitleLanguage, chapters, chaptersText
    });
    return success({ projectId: record.project.id, revision: document.revision, ...result });
  } catch (error) { return failure(error); }
});

async function projectListPayload() {
  const projects = await listCatalogProjects(userDataPath);
  return { projects: projects.map(({ project, active }) => ({
    id: project.id, name: project.name, status: project.status, durationMs: project.durationMs,
    updatedAt: project.updatedAt, active
  })) };
}

async function inspectPayload(projectId?: string) {
  const record = await resolveCatalogProject(userDataPath, projectId);
  const document = await readEditorDocument(record.rootPath);
  return {
    project: {
      id: record.project.id, name: record.project.name, status: record.project.status,
      durationMs: record.project.durationMs, active: record.active,
      media: Object.entries(record.project.tracks).map(([id, track]) => ({ id: `${record.project.id}:${id}`, track: id, relativePath: track?.path, mimeType: track?.mimeType }))
    },
    revision: document?.revision ?? 0,
    lastMutation: document?.lastMutation ?? null,
    timelineDuration: document ? getEditorDuration(document.state) : 0,
    editorState: document?.state ?? null,
    timeline: document?.state.timelineSegments ?? [],
    audioLevels: document?.state.audioLevels ?? {},
    zoomEffects: document?.state.zoomEffects ?? [],
    speedEffects: document?.state.speedEffects ?? [],
    transitions: document?.state.transitions ?? [],
    subtitles: document?.state.subtitles ?? [],
    subtitleLanguage: document?.state.subtitleLanguage ?? null,
    imports: document?.imports.map(({ relativePath: _relativePath, ...item }) => item) ?? [],
    editCapabilities: {
      removeContent: true, clipSequencing: true, audio: true, zoom: true,
      speedEffects: true, transitions: true, subtitles: true, textOverlays: true,
      layouts: true, backgrounds: true, cameraComposition: true, screenComposition: true,
      mediaImport: true, lyriaMusicGeneration: true, editorView: true, exportRange: true
    },
    exportCapabilities: {
      cuts: true, clipSequencing: true, transitions: true, audioMixing: true, cleanSubtitles: true,
      zoom: true, speedEffects: true,
      textOverlays: true, cameraCompositing: true, layouts: true, styledSubtitles: false
    }
  };
}

async function validateEditScope(input: {
  rootPath: string;
  userRequest: string;
  requestedActions: EditAction[];
  editingBasis: { mode: "analysis-guided"; analysisFingerprint: string } | { mode: "direct"; reason: string };
  operations: EditorEditOperation[];
}): Promise<void> {
  if (!input.userRequest.trim()) throw new Error("The original user request is required.");
  const actualActions = new Set(input.operations.map(operationAction));
  const declaredActions = new Set(input.requestedActions);
  if (declaredActions.size !== input.requestedActions.length) {
    throw new Error("requestedActions must not contain duplicates.");
  }
  const missing = [...actualActions].filter((action) => !declaredActions.has(action));
  const extra = [...declaredActions].filter((action) => !actualActions.has(action));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(`Edit scope mismatch. Missing categories: ${missing.join(", ") || "none"}; unused categories: ${extra.join(", ") || "none"}.`);
  }
  if (input.editingBasis.mode === "analysis-guided") {
    const analysis = await readCachedAnalysis(input.rootPath);
    if (!analysis || analysis.fingerprint !== input.editingBasis.analysisFingerprint) {
      throw new Error("The referenced analysis is missing or stale. Run start_analysis and use the fingerprint returned by get_analysis.");
    }
  }
}

function operationAction(operation: EditorEditOperation): EditAction {
  switch (operation.type) {
    case "remove_ranges":
    case "remove_pauses":
    case "remove_filler_words":
    case "trim_clip":
    case "delete_clip":
    case "cut_words":
    case "restore_words":
      return "remove_content";
    case "split_clip":
    case "move_clip":
    case "sequence_clips":
      return "restructure";
    case "set_audio":
    case "set_audio_lane":
    case "set_master_volume":
    case "set_background_audio":
      return "audio";
    case "set_zoom":
    case "remove_zoom":
    case "zoom_on_clicks":
      return "zoom";
    case "set_cursor":
      return "cursor";
    case "set_canvas_shape":
    case "set_screen_crop":
      return "layout";
    case "set_keyframes":
    case "remove_keyframes":
      return "keyframes";
    case "add_video_track":
    case "move_clip_to_track":
    case "set_clip_placement":
    case "set_video_track":
      return "tracks";
    case "set_speed":
    case "remove_speed":
      return "speed";
    case "set_transition":
    case "remove_transition":
      return "transitions";
    case "replace_subtitles":
    case "update_subtitle":
    case "set_subtitle_preferences":
    case "translate_subtitles":
    case "remove_subtitle_language":
      return "subtitles";
    case "set_text_overlay":
    case "remove_text_overlay":
      return "text";
    case "set_layout":
      return "layout";
    case "set_background":
      return "background";
    case "set_camera":
      return "camera";
    case "set_screen":
      return "screen";
    case "import_media":
      return "media";
    case "generate_music":
      return "music";
    case "set_editor_view":
      return "view";
    case "set_export_range":
      return "export_range";
    case "set_marker":
    case "remove_marker":
    case "set_chapters":
      return "markers";
    case "set_watermark":
    case "apply_brand_kit":
      return "brand";
    case "add_redaction":
    case "update_redaction":
    case "remove_redaction":
      return "hide";
    case "set_shape_overlay":
    case "remove_shape_overlay":
      return "shapes";
    case "set_voice_cleanup":
    case "set_music_ducking":
      return "audio_cleanup";
    case "set_color":
      return "color";
  }
}

function success(value: Record<string, unknown>) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }], structuredContent: value };
}
function failure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return { content: [{ type: "text" as const, text: message }], isError: true };
}
function readArgument(name: string): string | null {
  const index = process.argv.indexOf(name);
  return index >= 0 && typeof process.argv[index + 1] === "string" ? path.resolve(process.argv[index + 1]) : null;
}

void server.connect(new StdioServerTransport()).catch((error) => {
  process.stderr.write(`Open Video Craft MCP failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});

