/**
 * The editing tools every built-in assistant engine shares.
 *
 * Gemini, GPT and local Ollama models all edit through these four tools:
 * inspect_project, run_analysis (local Whisper/silence/filler analysis),
 * apply_edit_plan (validated by the shared Zod operation schema and applied
 * through applyAgentEdit with revision checks and .ovc/history checkpoints)
 * and undo_last_edit. Coding tools (Claude Code, Codex, Gemini CLI) reach the
 * same machinery through the bundled MCP server instead.
 */
import {
  applyAgentEdit,
  hasFreshDirtySession,
  readEditorDocument,
  undoAgentEdit
} from "./editor-document-store";
import {
  getProjectAnalysisJob,
  readCachedAnalysis,
  startProjectAnalysis
} from "./editor-analysis";
import { describePointerEvents, describeTranscript, getEditorDuration, getScreenItemId } from "../shared/editor-domain";
import { readPointerRecording } from "./pointer-recorder";
import type { EditorEditOperation } from "../shared/editor-domain";
import { operationSchema } from "../shared/editor-domain/operation-schema";
import { resolveCatalogProject } from "../mcp/project-catalog";
import type { GeminiChatUpdateEvent } from "../shared/types";

export interface EditorToolDeclaration {
  name: string;
  description: string;
  parameters: { type: "object"; properties: Record<string, unknown>; required?: string[] };
}

/** Per-conversation state the tools read and update. */
export interface EditorToolSession {
  lastEdit: { editId: string; revision: number; summary: string } | null;
}

export type EditorToolUpdate = (status: GeminiChatUpdateEvent["status"], message?: string | null) => void;

export interface EditorToolOutcome {
  response: Record<string, unknown>;
  appliedEdit?: { summary: string; editId: string };
  /** Set when the project changed, so a failed turn can still say so. */
  mutation?: string;
}

export const editorAgentInstructions = `You are the AI editing assistant inside Open Video Craft, a screen-recording video editor. You can inspect the user's project, run local analysis (transcript with word timestamps, silence ranges, filler-word candidates), and apply timeline edits.

Rules:
- Apply only what the user asked for; never add unrelated cleanup, zooms, speed-ups, captions, or transitions.
- Always call inspect_project before your first edit in a conversation, and run_analysis before content-aware edits (cuts, filler removal, generated subtitles). Layout, styling, view, audio-level, import, and music requests do not need analysis.
- Times are in seconds on the project timeline. Zoom scale is 1–4, targetX/targetY are 0–100 percent. Speed rates are integers 1–5. Transition types: crossfade, fade-black, slide-left, wipe-left (duration 0.1–2 s). Subtitle styles: clean, karaoke, boxed, pop.
- remove_pauses {minDuration, padding?} cuts every silence of at least minDuration seconds (keeping padding, default 0.15 s, next to speech) and must come before other timeline edits in the plan. remove_filler_words {words} cuts filler words from the transcript: words are um, uh, like, you-know, so ("like", "so" and "you know" are cut only where commas set them apart). Both ripple the video and mic together, let background music play through, and need run_analysis first; filler words also need subtitles with word timings.
- set_marker {marker: {id, time, title, chapter}} adds or updates a timeline marker; remove_marker {id} deletes one. set_chapters {chapters: [{time, title}]} replaces all chapters (earlier chapters become plain markers) and must follow YouTube's rules: the first at 0, at least 3, each 10 s or longer. Chapters go into exported MP4, MOV and WebM files.
- add_redaction {redaction: {id, label, start, end, x, y, width, height, style, strength, follow}} hides private info (emails, keys, names) on the screen recording. x/y/width/height are percent of the video picture (0–100, x+width and y+height at most 100); style blur, pixelate or solid (solid is safest for keys and passwords, blur can sometimes be reversed); strength 1–100; follow true keeps the box on the content as the page scrolls (the open editor tracks it). update_redaction {id, changes} and remove_redaction {id} change or remove one.
- cut_words {cuts: [{sentenceId, fromWord?, toWord?}]} cuts whole sentences, or words fromWord–toWord (0-based, inclusive), from the recording by its transcript, as ripple cuts that keep video and mic in sync; call get_transcript first for the sentence ids and word numbers. restore_words {sentenceIds?} brings cut words back (every cut word when sentenceIds is left out).
- set_cursor {clickEffect?, clickColor?, showShortcuts?} shows the clicks recorded with the screen as a short pulse (clickEffect ripple or ring; off hides them; clickColor #rrggbb) and the recorded key combos as a pill at the bottom (showShortcuts). zoom_on_clicks {depth} adds ordinary Zoom segments (ids click-zoom-N, depth 1.5, 2 or 2.5) that follow the recorded clicks; it replaces earlier click zooms and leaves zooms placed by hand alone; remove one with remove_zoom. Call get_pointer_events first: older recordings have no pointer data, and without the input helper only positions were recorded.
- set_canvas_shape {shape} picks the video's frame: wide (16:9), tall (9:16, Shorts and Reels), square (1:1) or portrait (4:5). Each non-16:9 shape keeps its own layout, set with set_screen_crop {shape?, screen?, x?, camera?, smoothing?, points?}: screen fit shows the whole 16:9 picture over a blurred fill; crop fills the frame with a window centred at x (percent of the 16:9 picture's width), or moving between points [{time, x}] with smoothing seconds of glide; follow plans those points from the recorded pointer so the cursor stays in view. camera bubble, band (a strip at the top) or hidden places the camera in the preview and the export.
- Video tracks: Video 1 is the main video; clips on Video 2 and above (track "overlay" in editorState, lane 0 = Video 2) are drawn over it, the highest in front, silent. add_video_track adds one. move_clip_to_track {segmentId | itemId, track (1 = Video 1), start?, end?, sourceStart?} moves a clip between tracks or adds media to one. set_clip_placement {segmentId, corner?, size? small|medium|large, x?, y?, width?, height?, fit? cover|contain, shape? square|rounded|circle, border?, entrance? cut|slide|grow} places it (x/y/width/height: the box in percent of the frame). set_video_track {track, hidden?, locked?}.
- set_keyframes {target, keyframes, replace?} animates target "camera" or "text:<overlay id>": each keyframe is {property x|y|scale|opacity, time (timeline seconds), value, easing? linear|smooth|overshoot|hold}; x and y are the centre in percent of the frame (-50..150), scale multiplies the size (0.1..5), opacity is 0..1; the easing shapes the move from that keyframe to the next. remove_keyframes {target, property?, times?} removes them. Both animate in the export; camera x, y and scale apply in bubble layouts, opacity in every layout.
- translate_subtitles {language, name?, lines: [{id, text}]} adds subtitles in another language that share the original timing. language is a code like es, de, hi, ja or pt-BR. Translate every line of editorState.subtitles yourself, natural and short (keep each line under 42 characters where you can; longer lines wrap when burned in), keep each line's id, never merge or split lines, and send at most 200 lines per call (calls add up, so a long video takes several). remove_subtitle_language {language} drops one. set_subtitle_preferences {shownLanguage} picks the language the preview shows and export burns in; null shows the original.
- set_shape_overlay {shape: {id, kind, start, end, x, y, width, height, color, lineWidth, animation, text?}} adds or replaces an arrow, box, highlight, numbered step, callout or spotlight, in percent of the frame like text overlays. kind is arrow, box, highlight, step, callout or spotlight; an arrow runs from x, y to its head at x + width, y + height (width/height may be negative); steps number themselves in time order; a callout shows text; a spotlight darkens everything outside its box. color is #rrggbb, lineWidth 1–24 px at 1080p (arrows and boxes), animation none, draw (draws itself in over 0.4 s) or pop. remove_shape_overlay {id} removes one.
- apply_brand_kit {parts?} adds the user's saved brand kit (Settings › Brand kit) in the open editor: watermark = the kit logo in a corner, intro = the intro clip before everything, outro = the outro clip after everything, lower_third = a name card. Leave parts out to add every part the kit has.
- set_watermark {importId?, corner?, opacity?, size?} pins an imported image (an item id from inspect_project) to a corner (top-left/top-right/bottom-left/bottom-right) of the whole video; opacity 10–100 %, size 4–40 % of the video width. importId null removes the watermark.
- set_voice_cleanup {noise?, noiseAmount?, loudness?, target?, segmentId?} cleans up the voice on export: noise removes steady background noise (fans, hum, keyboard; noiseAmount 0–100, 50 is moderate), loudness evens the level out to target LUFS (-14 for YouTube and most sites, -16 for podcasts, -23 for broadcast). With segmentId it turns noise or loudness on or off for that one clip only. Room echo can't be removed yet. set_music_ducking {enabled?, amount?} lowers background music by amount dB (3–24, 12 is typical) whenever someone talks.
- set_color {segmentId?, look?, brightness?, contrast?, saturation?, temperature?, vignette?, lut?, reset?} changes the colour of video clips: the whole video, or with segmentId one clip (whose own colour then wins over the whole video's). look is none, clean, warm, cool, mono or punchy and sets all five sliders; the other values then adjust them. brightness, contrast, saturation and temperature run -100 to 100 (0 = unchanged; temperature negative is cooler/bluer, positive warmer); vignette 0–100 darkens the corners. lut is the id of a .cube LUT the user imported, or null. reset returns to the original colours. Small values look natural: "a little warmer" is about temperature 20.
- The complete editor operation types are: set_color, set_voice_cleanup, set_music_ducking, remove_ranges, remove_pauses, remove_filler_words, set_marker, remove_marker, set_chapters, add_redaction, update_redaction, remove_redaction, set_shape_overlay, remove_shape_overlay, apply_brand_kit, set_watermark, trim_clip, delete_clip, split_clip, move_clip, sequence_clips, set_audio, set_audio_lane, set_master_volume, set_background_audio, set_layout, set_background, set_camera, set_screen, set_text_overlay, remove_text_overlay, set_subtitle_preferences, translate_subtitles, remove_subtitle_language, cut_words, restore_words, set_cursor, zoom_on_clicks, set_canvas_shape, set_screen_crop, set_keyframes, remove_keyframes, add_video_track, move_clip_to_track, set_clip_placement, set_video_track, set_editor_view, import_media, generate_music, set_zoom, remove_zoom, set_speed, remove_speed, set_transition, remove_transition, replace_subtitles, update_subtitle, and set_export_range.
- set_audio and set_audio_lane use gainDb (-60 to 12) plus muted. set_master_volume uses volume 0–100. set_editor_view accepts previewQuality high/low, timelineZoom 1–10, and previewZoom 0.65–1.6.
- set_layout uses layoutMode screen-only/camera-only/bubble/bubble-fill/presenter/side-by-side/side-overlap. set_background uses style real-world-1..6, gradient-1..3, or custom; category is image/gradient and custom also needs customImportId.
- set_camera may set size 8–60, position on the 3x3 top/middle/bottom-left/center/right grid, shape circle/rounded/square, borderStyle none/light/accent, contentTransform {x,y,scale,mirrored}, and frame {x,y,size}. set_screen may set position {x,y,scale}, aspectRatio auto/16:9/16:10/4:3, and cornerStyle flat/soft/round.
- set_text_overlay takes overlay {id,start,end,text,x,y,size,color,weight,animation}; x/y are 0–100, color is #RRGGBB, weight is 400/600/700/800, and animation is none/fade/pop/slide-up. remove_text_overlay takes id. set_subtitle_preferences takes optional language and style.
- import_media accepts paths plus placement media-bin/timeline/background-audio/custom-background and optional timelineStart. generate_music accepts engine lyria-clip/lyria-pro, prompt, and optional lyrics. Use these only when explicitly requested; they are queued for the open editor so local file access and saved provider credentials stay inside the app.
- apply_edit_plan applies one coherent plan; put every operation for the request in a single call when possible. Segment ids and item ids must come from inspect_project.
- If a tool reports a revision conflict, call inspect_project again and retry once with the new revision.
- After editing, tell the user plainly what changed. Keep answers short and concrete.
- Never mention internal revision numbers, edit IDs, or checkpoint details in user-facing replies.`;

export const editorToolDeclarations: EditorToolDeclaration[] = [
  {
    name: "inspect_project",
    description:
      "Read the complete saved project/editor state: timeline ids, media, revision, duration, composition/layout, backgrounds, camera/screen controls, text, subtitles, audio, and view settings.",
    parameters: { type: "object", properties: {} }
  },
  {
    name: "run_analysis",
    description:
      "Run (or fetch cached) local analysis: speech transcript with timestamps, silence ranges, filler-word candidates. Takes up to a couple of minutes on first run.",
    parameters: { type: "object", properties: {} }
  },
  {
    name: "apply_edit_plan",
    description:
      "Apply one revision-checked editor plan. Supports timeline edits, per-source/lane/master audio, layout/background/camera/screen composition, text overlays, subtitle settings, view quality/zoom, media import, Lyria music generation, effects, transitions, and export range.",
    parameters: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description: "One human-readable sentence describing the edit (shown to the user)."
        },
        baseRevision: {
          type: "number",
          description: "The project revision this plan was built against (from inspect_project)."
        },
        operations: {
          type: "array",
          description: "The typed edit operations.",
          items: { type: "object" }
        }
      },
      required: ["summary", "baseRevision", "operations"]
    }
  },
  {
    name: "get_transcript",
    description:
      "Read the recording as sentences of numbered words with timeline times, for cut_words and restore_words. Cut words show cut: true.",
    parameters: { type: "object", properties: {} }
  },
  {
    name: "get_pointer_events",
    description:
      "Read the clicks and key combos recorded with the screen, in timeline seconds, with click positions in percent of the screen video, for zoom_on_clicks and set_cursor.",
    parameters: { type: "object", properties: {} }
  },
  {
    name: "undo_last_edit",
    description: "Undo the most recent edit this assistant applied, if it is still the newest revision.",
    parameters: { type: "object", properties: {} }
  }
];

export class EditorToolRunner {
  constructor(
    private readonly input: {
      userDataPath: string;
      /** Ask the open editor window to flush unsaved changes to disk. */
      requestEditorFlush: () => void;
    }
  ) {}

  async execute(
    projectId: string,
    session: EditorToolSession,
    call: { name: string; args?: Record<string, unknown> },
    update: EditorToolUpdate
  ): Promise<EditorToolOutcome> {
    try {
      switch (call.name) {
        case "inspect_project": {
          update("inspecting");
          return { response: await this.inspectProject(projectId) };
        }
        case "get_transcript": {
          update("inspecting");
          const record = await resolveCatalogProject(this.input.userDataPath, projectId);
          const document = await readEditorDocument(record.rootPath);
          if (!document) return { response: { error: "The project has no saved editor timeline." } };
          return { response: { revision: document.revision, ...describeTranscript(document.state) } };
        }
        case "get_pointer_events": {
          update("inspecting");
          const record = await resolveCatalogProject(this.input.userDataPath, projectId);
          const document = await readEditorDocument(record.rootPath);
          if (!document) return { response: { error: "The project has no saved editor timeline." } };
          const recording = await readPointerRecording(record.rootPath);
          return {
            response: {
              revision: document.revision,
              cursor: document.state.cursor ?? null,
              ...describePointerEvents(document.state, recording, getScreenItemId(record.project.id))
            }
          };
        }
        case "run_analysis": {
          update("analyzing", "Analyzing the recording locally…");
          return { response: await this.runAnalysis(projectId) };
        }
        case "apply_edit_plan": {
          update("applying-edit", "Applying the edit…");
          const summary = typeof call.args?.summary === "string" ? call.args.summary : "AI edit";
          const baseRevision = Number(call.args?.baseRevision);
          if (!Number.isInteger(baseRevision) || baseRevision < 0) {
            return { response: { error: "baseRevision must come from inspect_project." } };
          }
          const rawOperations = Array.isArray(call.args?.operations) ? call.args.operations : [];
          const operations: EditorEditOperation[] = [];
          for (const raw of rawOperations) {
            const parsed = operationSchema.safeParse(raw);
            if (!parsed.success) {
              return {
                response: {
                  error: `Invalid operation: ${parsed.error.issues[0]?.message ?? "schema mismatch"} at ${JSON.stringify(raw).slice(0, 200)}`
                }
              };
            }
            operations.push(parsed.data as EditorEditOperation);
          }
          if (operations.length === 0) {
            return { response: { error: "operations must contain at least one edit operation." } };
          }

          const record = await resolveCatalogProject(this.input.userDataPath, projectId);
          await this.flushEditorIfDirty(record.rootPath);
          const result = await applyAgentEdit({
            rootPath: record.rootPath,
            baseRevision,
            summary,
            operations
          });
          session.lastEdit = {
            editId: result.editId,
            revision: result.document.revision,
            summary
          };
          return {
            mutation: `The requested edit was applied successfully: ${summary}`,
            response: {
              revision: result.document.revision,
              editId: result.editId,
              duration: result.edit.duration,
              warnings: result.edit.warnings,
              affectedClipIds: result.edit.affectedClipIds
            },
            appliedEdit: { summary, editId: result.editId }
          };
        }
        case "undo_last_edit": {
          if (!session.lastEdit) {
            return { response: { error: "There is no edit from this conversation to undo." } };
          }
          const undoneSummary = session.lastEdit.summary;
          const record = await resolveCatalogProject(this.input.userDataPath, projectId);
          const document = await undoAgentEdit({
            rootPath: record.rootPath,
            baseRevision: session.lastEdit.revision,
            editId: session.lastEdit.editId
          });
          session.lastEdit = null;
          return {
            response: { revision: document.revision, undone: true },
            mutation: `The previous edit was undone successfully: ${undoneSummary}`
          };
        }
        default:
          return { response: { error: `Unknown tool "${call.name}".` } };
      }
    } catch (error) {
      return { response: { error: error instanceof Error ? error.message : String(error) } };
    }
  }

  async inspectProject(projectId: string): Promise<Record<string, unknown>> {
    const record = await resolveCatalogProject(this.input.userDataPath, projectId);
    await this.flushEditorIfDirty(record.rootPath);
    const document = await readEditorDocument(record.rootPath);
    return {
      project: { id: record.project.id, name: record.project.name, status: record.project.status },
      revision: document?.revision ?? 0,
      timelineDuration: document ? getEditorDuration(document.state) : 0,
      editorState: document?.state ?? null,
      timeline: document?.state.timelineSegments ?? [],
      zoomEffects: document?.state.zoomEffects ?? [],
      speedEffects: document?.state.speedEffects ?? [],
      transitions: document?.state.transitions ?? [],
      subtitles: (document?.state.subtitles ?? []).slice(0, 200),
      subtitleStyle: document?.state.subtitleStyle ?? "clean",
      audioLevels: document?.state.audioLevels ?? {},
      backgroundAudioIds: document?.state.backgroundAudioIds ?? [],
      trimRange: document?.state.trimRange ?? null,
      imports: (document?.imports ?? []).map((item) => ({
        id: item.id, name: item.name, kind: item.kind, duration: item.duration
      }))
    };
  }

  async flushEditorIfDirty(rootPath: string): Promise<void> {
    // The renderer autosaves ~1.5 s after changes. Ask it to flush first so
    // inspection and revision-checked edits both operate on the current state.
    if (!(await hasFreshDirtySession(rootPath))) return;

    this.input.requestEditorFlush();
    const flushDeadline = Date.now() + 5000;
    while (await hasFreshDirtySession(rootPath)) {
      if (Date.now() >= flushDeadline) {
        throw new Error("The project still has unsaved changes. Wait for autosave, then retry.");
      }
      await sleep(300);
    }
  }

  async runAnalysis(projectId: string): Promise<Record<string, unknown>> {
    const record = await resolveCatalogProject(this.input.userDataPath, projectId);
    const cached = await readCachedAnalysis(record.rootPath);
    if (cached) {
      return summarizeAnalysis(cached);
    }
    const editor = await readEditorDocument(record.rootPath);
    const job = await startProjectAnalysis({
      rootPath: record.rootPath,
      project: record.project,
      editor
    });
    // Poll the in-process job until it settles (analysis is local and bounded).
    const deadline = Date.now() + 10 * 60_000;
    let current = job;
    while (current.status === "queued" || current.status === "analyzing") {
      if (Date.now() > deadline) {
        return { error: "Analysis timed out." };
      }
      await sleep(1500);
      current = getProjectAnalysisJob(job.jobId) ?? current;
    }
    if (current.status === "error" || !current.result) {
      return { error: current.message || "Analysis failed." };
    }
    return summarizeAnalysis(current.result);
  }
}

export function summarizeAnalysis(analysis: {
  fingerprint: string;
  timelineDurationSeconds?: number;
  transcript?: { language: string | null; segments: unknown[] } | null;
  silenceRanges?: Array<{ start: number; end: number; duration: number }>;
  editCandidates?: { fillerWords?: unknown[] };
  warnings?: string[];
}): Record<string, unknown> {
  return {
    fingerprint: analysis.fingerprint,
    timelineDurationSeconds: analysis.timelineDurationSeconds ?? null,
    transcript: analysis.transcript ?? null,
    silenceRanges: (analysis.silenceRanges ?? []).slice(0, 100),
    fillerWordCandidates: (analysis.editCandidates?.fillerWords ?? []).slice(0, 100),
    warnings: analysis.warnings ?? []
  };
}


function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
