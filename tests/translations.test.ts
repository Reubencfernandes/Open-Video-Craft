import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportEditorProjectToPath } from "../src/main/composition-export";
import { getEffectiveSubtitleMode } from "../src/main/editor-export";
import { resolveFfmpegPath } from "../src/main/ffmpeg";
import {
  applyEditorOperations,
  countUntranslated,
  createDefaultEditorState,
  findLongLines,
  getIso3Language,
  getLanguageName,
  getSubtitlesInLanguage,
  getTextWidth,
  validateEditorStateSnapshot
} from "../src/shared/editor-domain";
import type { EditorStateSnapshot, SubtitleSegment } from "../src/shared/editor-domain";
import type { EditorProjectStateFile, ProjectFile } from "../src/shared/types";

const exec = promisify(execFile);

const subtitles: SubtitleSegment[] = [
  { id: "s1", start: 0, end: 0.9, text: "Clips snap together as you drag them.", words: [{ start: 0, end: 0.4, text: "Clips" }] },
  { id: "s2", start: 1, end: 1.9, text: "Copy it now." }
];

function withSubtitles(): EditorStateSnapshot {
  return { ...createDefaultEditorState(), subtitles, subtitleLanguage: "en" };
}

describe("translated subtitles", () => {
  it("adds, merges and removes languages through the operations", () => {
    let state = applyEditorOperations(withSubtitles(), [{
      type: "translate_subtitles", language: "es", lines: [{ id: "s1", text: "Los clips se unen al arrastrarlos." }]
    }]).state;
    expect(state.subtitleTranslations).toEqual([{ language: "es", name: "Spanish", lines: { s1: "Los clips se unen al arrastrarlos." } }]);
    expect(countUntranslated(state.subtitles, state.subtitleTranslations![0])).toBe(1);

    // A second call adds up instead of replacing.
    state = applyEditorOperations(state, [
      { type: "translate_subtitles", language: "es", lines: [{ id: "s2", text: "Cópiala ahora." }] },
      { type: "set_subtitle_preferences", shownLanguage: "es" }
    ]).state;
    expect(state.subtitleTranslations![0].lines).toEqual({ s1: "Los clips se unen al arrastrarlos.", s2: "Cópiala ahora." });
    expect(state.subtitleShownLanguage).toBe("es");
    expect(validateEditorStateSnapshot(state)).toBe(true);

    expect(() => applyEditorOperations(state, [{ type: "translate_subtitles", language: "de", lines: [{ id: "nope", text: "x" }] }]))
      .toThrow(/Unknown subtitle "nope"/);
    expect(() => applyEditorOperations(state, [{ type: "translate_subtitles", language: "en", lines: [{ id: "s1", text: "x" }] }]))
      .toThrow(/already in English/);
    expect(() => applyEditorOperations(state, [{ type: "set_subtitle_preferences", shownLanguage: "ja" }]))
      .toThrow(/no Japanese subtitles/);
    expect(() => applyEditorOperations(createDefaultEditorState(), [{ type: "translate_subtitles", language: "es", lines: [{ id: "s1", text: "x" }] }]))
      .toThrow(/no subtitles to translate/);

    state = applyEditorOperations(state, [{ type: "remove_subtitle_language", language: "es" }]).state;
    expect(state.subtitleTranslations).toEqual([]);
    expect(state.subtitleShownLanguage).toBeNull();
  });

  it("shows a language on the original timing and spots lines that wrap", () => {
    const translations = [{ language: "de", name: "German", lines: { s1: "Clips rasten beim Ziehen automatisch aneinander ein." } }];
    const shown = getSubtitlesInLanguage(subtitles, translations, "de");
    expect(shown[0]).toEqual({ id: "s1", start: 0, end: 0.9, text: "Clips rasten beim Ziehen automatisch aneinander ein." });
    // No translation yet: the original line stays.
    expect(shown[1].text).toBe("Copy it now.");
    expect(getSubtitlesInLanguage(subtitles, translations, null)).toBe(subtitles);
    expect(findLongLines(subtitles, translations[0])).toEqual(["s1"]);

    // Japanese characters take two columns.
    expect(getTextWidth("こんにちは")).toBe(10);
    expect(getTextWidth("hello")).toBe(5);
    expect(getLanguageName("pt-BR")).toBe("Portuguese");
    expect(getIso3Language("ja")).toBe("jpn");
    expect(getIso3Language(null)).toBe("und");
  });

  it("only offers tracks where the container can hold them", () => {
    expect(getEffectiveSubtitleMode({ format: "mp4", subtitleMode: "tracks" })).toBe("tracks");
    expect(getEffectiveSubtitleMode({ format: "gif", subtitleMode: "tracks" })).toBe("sidecar");
    expect(getEffectiveSubtitleMode({ format: "mp3", subtitleMode: "tracks" })).toBe("sidecar");
    expect(getEffectiveSubtitleMode({ format: "mp3", subtitleMode: "burn-in" })).toBe("none");
  });
});

describe("translated subtitles in a real export", () => {
  let directory = "";
  let root = "";
  const project = { id: "p", tracks: { screen: { path: "media/screen.mp4" } } } as unknown as ProjectFile;
  const state: EditorStateSnapshot = {
    ...withSubtitles(),
    timelineSegments: [{ id: "clip-1", itemId: "p:screen", track: "video", lane: 0, start: 0, end: 2, sourceStart: 0 }],
    subtitleTranslations: [
      { language: "es", name: "Spanish", lines: { s1: "Los clips se unen al arrastrarlos.", s2: "Cópiala ahora." } },
      { language: "ja", name: "Japanese", lines: { s1: "ドラッグするとクリップがくっつきます。" } }
    ]
  };
  const exportAs = (name: string, subtitleMode: "sidecar" | "tracks" | "burn-in", subtitleLanguage?: string | null) =>
    exportEditorProjectToPath({
      rootPath: root, project, outputPath: path.join(directory, name), format: "mp4", resolution: "720p",
      subtitleMode, subtitleLanguage, chapters: false,
      document: { imports: [], state } as unknown as EditorProjectStateFile
    });

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-translation-test-"));
    root = path.join(directory, "project");
    await fs.mkdir(path.join(root, "media"), { recursive: true });
    await exec(resolveFfmpegPath(), [
      "-y", "-f", "lavfi", "-i", "color=c=0x305070:s=640x360:r=30:d=2", "-pix_fmt", "yuv420p", path.join(root, "media", "screen.mp4")
    ]);
  }, 60_000);

  afterAll(async () => {
    if (directory) await fs.rm(directory, { recursive: true, force: true });
  });

  it("saves one .srt per language", async () => {
    const result = await exportAs("files.mp4", "sidecar");
    expect(result.subtitlePath).toBe(path.join(directory, "files.srt"));
    expect(await fs.readFile(path.join(directory, "files.srt"), "utf8")).toContain("Clips snap together as you drag them.");
    const spanish = await fs.readFile(path.join(directory, "files.es.srt"), "utf8");
    expect(spanish).toContain("Los clips se unen al arrastrarlos.");
    expect(spanish).toContain("Cópiala ahora.");
    // Untranslated lines keep the original text, on the original timing.
    const japanese = await fs.readFile(path.join(directory, "files.ja.srt"), "utf8");
    expect(japanese).toContain("00:00:00,000 --> 00:00:00,900\r\nドラッグするとクリップがくっつきます。");
    expect(japanese).toContain("Copy it now.");
  }, 120_000);

  it("puts every language into the MP4 as subtitle tracks", async () => {
    await exportAs("tracks.mp4", "tracks");
    const output = path.join(directory, "tracks.mp4");
    // FFmpeg prints the stream list to stderr when it has no output to write.
    const probe = await exec(resolveFfmpegPath(), ["-hide_banner", "-i", output]).catch((error: { stderr: string }) => error);
    const languages = [...probe.stderr.matchAll(/Stream #0:\d+\S*\((\w+)\): Subtitle: mov_text/g)].map((match) => match[1]);
    expect(languages).toEqual(["eng", "spa", "jpn"]);
    const { stdout } = await exec(resolveFfmpegPath(), ["-v", "error", "-i", output, "-map", "0:s:1", "-f", "srt", "-"]);
    expect(stdout).toContain("Los clips se unen al arrastrarlos.");
    await expect(fs.access(path.join(directory, "tracks.srt"))).rejects.toThrow();
  }, 120_000);

  it("burns in the language picked for export", async () => {
    // Same frame with and without the Spanish line: burning in changes pixels.
    await exportAs("burn-es.mp4", "burn-in", "es");
    const frame = async (file: string) => (await exec(resolveFfmpegPath(), [
      "-v", "error", "-ss", "0.5", "-i", path.join(directory, file), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"
    ], { encoding: "buffer" })).stdout;
    const spanish = await frame("burn-es.mp4");
    await exportAs("burn-en.mp4", "burn-in", null);
    const english = await frame("burn-en.mp4");
    expect(spanish.length).toBe(english.length);
    expect(spanish.equals(english)).toBe(false);
  }, 120_000);
});
