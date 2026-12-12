/**
 * Clean up audio helpers outside the export itself: how loud the voice is
 * (the export check warns when it's quiet), and a short before/after render
 * at the playhead so the panel's Listen buttons play the real result.
 */
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { collectTimelineSources, exportEditorProjectToPath } from "./composition-export";
import { mediaHasAudio, resolveFfmpegPath } from "./ffmpeg";
import { getEffectiveAudioLevel, isVoiceItem } from "../shared/editor-domain";
import type { EditorStateSnapshot } from "../shared/editor-domain";
import type { EditorProjectStateFile, ProjectFile } from "../shared/types";

/** Longest stretch of voice measured, so a long video doesn't take ages. */
const maximumMeasuredSeconds = 600;
const maximumMeasuredClips = 60;
export const cleanupPreviewSeconds = 8;

export interface AudioCleanupInput {
  rootPath: string;
  project: ProjectFile;
  document: EditorProjectStateFile;
}

/**
 * Integrated loudness of the voice as it plays now (volumes applied, no clean
 * up), in LUFS; null when nothing on the timeline counts as voice.
 */
export async function measureVoiceLoudness(input: AudioCleanupInput): Promise<number | null> {
  const { state } = input.document;
  const sources = collectTimelineSources(input.rootPath, input.project, input.document);
  const clips: Array<{ path: string; sourceStart: number; duration: number; volume: number }> = [];
  let total = 0;
  for (const segment of [...state.timelineSegments].sort((a, b) => a.start - b.start)) {
    if (!isVoiceItem(segment.itemId, input.project.id, state.backgroundAudioIds)) continue;
    const source = sources.get(segment.itemId);
    if (!source || source.kind === "image") continue;
    // Clips on Video 2 and above are silent.
    if (segment.track === "overlay") continue;
    const level = getEffectiveAudioLevel(state.audioLevels, segment.itemId, segment.track === "audio" ? segment.lane : null);
    const volume = level.muted ? 0 : level.volume / 100 * state.masterVolume / 100;
    if (volume <= 0) continue;
    if (source.kind === "video" && !(await mediaHasAudio(source.path))) continue;
    const duration = Math.min(segment.end - segment.start, maximumMeasuredSeconds - total);
    if (duration <= 0.05) break;
    clips.push({ path: source.path, sourceStart: segment.sourceStart, duration, volume });
    total += duration;
    if (clips.length >= maximumMeasuredClips || total >= maximumMeasuredSeconds) break;
  }
  if (clips.length === 0) return null;

  const args = ["-hide_banner", "-nostdin"];
  const filters: string[] = [];
  clips.forEach((clip, index) => {
    if (clip.sourceStart > 0) args.push("-ss", clip.sourceStart.toFixed(3));
    args.push("-t", clip.duration.toFixed(3), "-i", clip.path);
    filters.push(`[${index}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${clip.volume.toFixed(4)}[m${index}]`);
  });
  filters.push(`${clips.map((_, index) => `[m${index}]`).join("")}concat=n=${clips.length}:v=0:a=1,ebur128=framelog=quiet[out]`);
  args.push("-filter_complex", filters.join(";"), "-map", "[out]", "-f", "null", "-");
  return parseIntegratedLoudness(await runFfmpegForLog(args));
}

/** The summary's integrated loudness; FFmpeg reports silence as -70 LUFS. */
export function parseIntegratedLoudness(log: string): number | null {
  const matches = [...log.matchAll(/\bI:\s+(-?\d+(?:\.\d+)?) LUFS/g)];
  const last = matches[matches.length - 1];
  return last ? Number(last[1]) : null;
}

/**
 * Renders `cleanupPreviewSeconds` of the mix from `time`, once as it is and
 * once cleaned up, as MP3 bytes. Speed changes and transitions are left out:
 * this is for hearing the voice and music, not the cut.
 */
export async function renderCleanupPreview(input: AudioCleanupInput & { time: number }): Promise<{
  start: number;
  end: number;
  before: Uint8Array;
  after: Uint8Array;
}> {
  const { state } = input.document;
  const timelineEnd = state.timelineSegments.reduce((maximum, segment) => Math.max(maximum, segment.end), 0);
  if (timelineEnd <= 0.2) throw new Error("Add something with sound to the timeline first.");
  const start = Math.max(0, Math.min(input.time, timelineEnd - cleanupPreviewSeconds));
  const end = Math.min(timelineEnd, start + cleanupPreviewSeconds);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-cleanup-preview-"));
  try {
    const render = async (name: string, cleaned: boolean) => {
      const outputPath = path.join(directory, `${name}.mp3`);
      const previewState: EditorStateSnapshot = {
        ...state,
        transitions: [],
        speedEffects: [],
        trimRange: { start: 0, end: 0 },
        ...(cleaned ? {} : {
          voiceCleanup: undefined,
          musicDucking: undefined,
          timelineSegments: state.timelineSegments.map(({ cleanup: _cleanup, ...segment }) => segment)
        })
      };
      await exportEditorProjectToPath({
        rootPath: input.rootPath,
        project: input.project,
        document: { ...input.document, state: previewState },
        outputPath,
        format: "mp3",
        resolution: "720p",
        subtitleMode: "none",
        trimStart: start,
        trimEnd: end,
        chapters: false,
        chaptersText: false
      });
      return new Uint8Array(await fs.readFile(outputPath));
    };
    const before = await render("before", false);
    const after = await render("after", true);
    return { start, end, before, after };
  } finally {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

function runFfmpegForLog(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveFfmpegPath(), args, { windowsHide: true });
    // Only the tail matters: the summary comes last.
    let log = "";
    child.stderr.on("data", (chunk: Buffer) => {
      log = (log + chunk.toString("utf8")).slice(-8000);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(log);
      else reject(new Error(`FFmpeg couldn't measure the loudness (exit ${code}).`));
    });
  });
}
