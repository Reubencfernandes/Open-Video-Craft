import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { measureVoiceLoudness, parseIntegratedLoudness, renderCleanupPreview } from "../src/main/audio-cleanup";
import { exportEditorProjectToPath, planAudioCleanup } from "../src/main/composition-export";
import { pickNoiseFloor } from "../src/main/noise-floor";

const inf = () => Infinity;
import { createAudioCleanupFilters, createDuckFilter, resolveFfmpegPath } from "../src/main/ffmpeg";
import {
  applyEditorOperations,
  createDefaultEditorState,
  getDuckGain,
  getDuckRanges,
  getNoiseReductionDb,
  isVoiceItem,
  validateEditorStateSnapshot
} from "../src/shared/editor-domain";
import type { EditorStateSnapshot, TimelineSegment } from "../src/shared/editor-domain";
import type { EditorProjectStateFile, ProjectFile } from "../src/shared/types";

const exec = promisify(execFile);

function segment(id: string, itemId: string, start: number, end: number, extra: Partial<TimelineSegment> = {}): TimelineSegment {
  return { id, itemId, track: "audio", lane: 0, start, end, sourceStart: 0, ...extra };
}

const screen = segment("screen-1", "p:screen", 0, 6, { track: "video" });

function state(patch: Partial<EditorStateSnapshot> = {}): EditorStateSnapshot {
  return {
    ...createDefaultEditorState(),
    timelineSegments: [screen, segment("mic-1", "p:audio", 0, 6), segment("music-clip", "music", 0, 6, { lane: 1 })],
    backgroundAudioIds: ["music"],
    ...patch
  };
}

describe("clean up audio settings", () => {
  it("merges voice clean up, per-clip clean up and ducking through operations", () => {
    const result = applyEditorOperations(state(), [
      { type: "set_voice_cleanup", noise: true, loudness: true, target: -16 },
      { type: "set_voice_cleanup", noiseAmount: 80 },
      { type: "set_voice_cleanup", segmentId: "mic-1", noise: true },
      { type: "set_music_ducking", enabled: true }
    ]);
    const next = result.state;
    expect(next.voiceCleanup).toEqual({ noise: true, noiseAmount: 80, loudness: true, target: -16 });
    expect(next.musicDucking).toEqual({ enabled: true, amount: 12 });
    expect(next.timelineSegments[1].cleanup).toEqual({ noise: true });
    expect(validateEditorStateSnapshot(next)).toBe(true);

    // Turning a clip's last option off removes the field.
    const off = applyEditorOperations(next, [{ type: "set_voice_cleanup", segmentId: "mic-1", noise: false }]);
    expect(off.state.timelineSegments[1]).not.toHaveProperty("cleanup");
    expect(validateEditorStateSnapshot({ ...next, musicDucking: { enabled: true, amount: 40 } })).toBe(false);
    expect(validateEditorStateSnapshot({ ...next, voiceCleanup: { ...next.voiceCleanup!, target: -10 } })).toBe(false);
  });

  it("knows voice from music and system audio", () => {
    expect(isVoiceItem("p:audio", "p", ["music"])).toBe(true);
    expect(isVoiceItem("intro-video", "p", ["music"])).toBe(true);
    expect(isVoiceItem("music", "p", ["music"])).toBe(false);
    expect(isVoiceItem("p:system-audio", "p", ["music"])).toBe(false);
    expect(getNoiseReductionDb(50)).toBe(14);
    expect(getNoiseReductionDb(0)).toBe(4);
  });

  it("keeps the music down across short pauses and eases in and out", () => {
    const ranges = getDuckRanges([{ start: 5, end: 6 }, { start: 2, end: 3 }, { start: 3.5, end: 4 }]);
    expect(ranges).toEqual([{ start: 2, end: 4 }, { start: 5, end: 6 }]);
    expect(getDuckGain(ranges, 1, 12)).toBe(1);
    expect(getDuckGain(ranges, 3, 12)).toBeCloseTo(10 ** (-12 / 20), 5);
    // Halfway down 0.1 s before speech starts, back up 0.5 s after it ends.
    expect(getDuckGain(ranges, 1.9, 12)).toBeCloseTo(1 - (1 - 10 ** (-12 / 20)) / 2, 5);
    expect(getDuckGain(ranges, 4.5, 12)).toBe(1);

    const filter = createDuckFilter(ranges, 12, 0, 4.2);
    // The range at 5 s is past this clip, so only one term.
    expect(filter.match(/clip\(/g)).toHaveLength(1);
    expect(filter).toContain(":eval=frame");
    expect(createDuckFilter(ranges, 12, 10, 12)).toBe("");
    expect(createAudioCleanupFilters({ denoise: { reduction: 14, floor: -46 }, level: -16 }))
      .toBe(",afftdn=nr=14:nf=-46,loudnorm=I=-16:TP=-2:LRA=7,aresample=48000");
    expect(pickNoiseFloor([-20, -51, -50.5, -inf(), -30, -25, -22, -21, -24, -23, -26, -28])).toBe(-45);
    expect(pickNoiseFloor([])).toBe(-50);
    expect(createAudioCleanupFilters(undefined)).toBe("");
  });

  it("reads FFmpeg's integrated loudness", () => {
    expect(parseIntegratedLoudness("  Integrated loudness:\n    I:         -24.3 LUFS\n    Threshold: -34.6 LUFS")).toBe(-24.3);
    expect(parseIntegratedLoudness("nothing")).toBeNull();
  });
});

describe("clean up audio in a real export", () => {
  let root = "";
  const project = { id: "p", tracks: { screen: { path: "media/screen.mp4" }, micWav: { path: "media/mic.wav" } } } as unknown as ProjectFile;
  const imports = [{ id: "music", kind: "audio", relativePath: "media/music.wav" }];

  function documentFor(patch: Partial<EditorStateSnapshot>): EditorProjectStateFile {
    return { imports, state: state(patch) } as unknown as EditorProjectStateFile;
  }

  async function exportMp3(name: string, patch: Partial<EditorStateSnapshot>): Promise<string> {
    const outputPath = path.join(root, `${name}.mp3`);
    await exportEditorProjectToPath({
      rootPath: root, project, document: documentFor(patch), outputPath,
      format: "mp3", resolution: "720p", subtitleMode: "none", chapters: false
    });
    return outputPath;
  }

  /** RMS level in dB of `seconds` from `start`, optionally through a narrow band-pass. */
  async function rmsDb(file: string, start: number, seconds: number, band?: number): Promise<number> {
    const filter = `${band ? `bandpass=f=${band}:width_type=q:w=6,` : ""}astats=measure_overall=RMS_level:measure_perchannel=none`;
    const { stderr } = await exec(resolveFfmpegPath(), [
      "-hide_banner", "-ss", String(start), "-t", String(seconds), "-i", file, "-af", filter, "-f", "null", "-"
    ]);
    const matches = [...stderr.matchAll(/RMS level dB:\s*(-?[\d.]+|-inf)/g)];
    const value = matches[matches.length - 1]?.[1];
    return value === "-inf" || value === undefined ? -200 : Number(value);
  }

  async function loudness(file: string): Promise<number | null> {
    const { stderr } = await exec(resolveFfmpegPath(), ["-hide_banner", "-i", file, "-af", "ebur128=framelog=quiet", "-f", "null", "-"]);
    return parseIntegratedLoudness(stderr);
  }

  beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-audio-cleanup-"));
    await fs.mkdir(path.join(root, "media"));
    // The "voice": quiet hiss throughout, with a 1 kHz tone (the talking) from 2 s to 4 s.
    // FFmpeg's sine source plays at 1/8 amplitude, so 0.4 makes a 0.05 tone (-26 dBFS).
    await exec(resolveFfmpegPath(), [
      "-y", "-f", "lavfi", "-i", "anoisesrc=d=6:c=white:a=0.005:r=48000:seed=7",
      "-f", "lavfi", "-i", "sine=frequency=1000:duration=6:sample_rate=48000",
      "-filter_complex", "[1:a]volume='if(between(t,2,4),0.4,0)':eval=frame[talk];[0:a][talk]amix=inputs=2:normalize=0,aformat=channel_layouts=mono[out]",
      "-map", "[out]", path.join(root, "media", "mic.wav")
    ]);
    await exec(resolveFfmpegPath(), [
      "-y", "-f", "lavfi", "-i", "color=c=gray:s=320x180:r=30:d=6", "-pix_fmt", "yuv420p", "-an", path.join(root, "media", "screen.mp4")
    ]);
    // The "music": a steady 220 Hz tone.
    await exec(resolveFfmpegPath(), [
      "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=6:sample_rate=48000",
      "-af", "volume=0.8", path.join(root, "media", "music.wav")
    ]);
  }, 60_000);

  afterAll(async () => {
    if (root) await fs.rm(root, { recursive: true, force: true });
  });

  it("plans clean up only where it belongs", async () => {
    const plan = await planAudioCleanup({
      rootPath: root, project, format: "mp4",
      document: documentFor({
        voiceCleanup: { noise: true, noiseAmount: 50, loudness: false, target: -16 },
        musicDucking: { enabled: true, amount: 12 },
        timelineSegments: [
          screen,
          segment("mic-1", "p:audio", 0, 6),
          segment("music-clip", "music", 0, 6, { lane: 1 }),
          segment("sys", "p:system-audio", 0, 6, { lane: 2, cleanup: { loudness: true } })
        ]
      })
    });
    expect(plan.loudnessTarget).toBeNull();
    // The hiss in the fixture is about -51 dB RMS.
    expect(plan.segment(segment("mic-1", "p:audio", 0, 6))).toEqual({ denoise: { reduction: 14, floor: -46 } });
    expect(plan.segment(segment("music-clip", "music", 0, 6))).toEqual({ duck: true });
    // System audio isn't voice, but its own clip setting still applies.
    expect(plan.segment(segment("sys", "p:system-audio", 0, 6, { cleanup: { loudness: true } }))).toEqual({ level: -16 });
    // The talking is found from the voice alone.
    expect(plan.ducking?.ranges).toHaveLength(1);
    expect(plan.ducking!.ranges[0].start).toBeCloseTo(2, 1);
    expect(plan.ducking!.ranges[0].end).toBeCloseTo(4, 1);
  }, 60_000);

  it("measures a quiet voice and levels the export to the target", async () => {
    const measured = await measureVoiceLoudness({ rootPath: root, project, document: documentFor({}) });
    expect(measured).not.toBeNull();
    expect(measured!).toBeLessThan(-20);

    const plain = await exportMp3("plain", {});
    const levelled = await exportMp3("levelled", { voiceCleanup: { noise: false, noiseAmount: 50, loudness: true, target: -14 } });
    expect(await loudness(plain)).toBeLessThan(-18);
    expect(Math.abs((await loudness(levelled))! + 14)).toBeLessThan(2);
  }, 120_000);

  it("removes background noise between words", async () => {
    const noVoiceMusic = { backgroundAudioIds: ["music"], timelineSegments: [screen, segment("mic-1", "p:audio", 0, 6)] };
    const plain = await exportMp3("noisy", noVoiceMusic);
    const cleaned = await exportMp3("denoised", { ...noVoiceMusic, voiceCleanup: { noise: true, noiseAmount: 100, loudness: false, target: -14 } });
    const before = await rmsDb(plain, 0.5, 1.2);
    const after = await rmsDb(cleaned, 0.5, 1.2);
    expect(before - after).toBeGreaterThan(6);
    // The talking itself survives.
    expect(Math.abs(await rmsDb(cleaned, 2.4, 1.2, 1000) - await rmsDb(plain, 2.4, 1.2, 1000))).toBeLessThan(2);
  }, 120_000);

  it("lowers the music while someone talks, by the amount asked", async () => {
    const ducked = await exportMp3("ducked", { musicDucking: { enabled: true, amount: 12 } });
    const plain = await exportMp3("unducked", {});
    const quietPart = await rmsDb(ducked, 0.4, 1.2, 220);
    const talkingPart = await rmsDb(ducked, 2.4, 1.2, 220);
    expect(quietPart - talkingPart).toBeGreaterThan(10);
    expect(quietPart - talkingPart).toBeLessThan(14);
    // Back up after the talking ends.
    expect(Math.abs(await rmsDb(ducked, 4.8, 1, 220) - await rmsDb(plain, 4.8, 1, 220))).toBeLessThan(1);
  }, 120_000);

  it("renders a before and after preview at the playhead", async () => {
    const preview = await renderCleanupPreview({
      rootPath: root, project, time: 1,
      document: documentFor({ musicDucking: { enabled: true, amount: 18 } })
    });
    expect(preview.start).toBe(0);
    expect(preview.end).toBe(6);
    expect(preview.before.byteLength).toBeGreaterThan(1000);
    expect(preview.after.byteLength).toBeGreaterThan(1000);
    const before = path.join(root, "preview-before.mp3");
    const after = path.join(root, "preview-after.mp3");
    await fs.writeFile(before, preview.before);
    await fs.writeFile(after, preview.after);
    expect(await rmsDb(before, 2.4, 1.2, 220) - await rmsDb(after, 2.4, 1.2, 220)).toBeGreaterThan(14);
  }, 120_000);
});
