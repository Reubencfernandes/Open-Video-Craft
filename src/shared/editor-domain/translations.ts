/**
 * Translated subtitles: a language's text for each original subtitle line,
 * keyed by the line's id, so every language shares the original timing.
 */
import type { SubtitleSegment, SubtitleTranslation } from "./types";

/** Languages offered by "Add language", with the ISO 639-2 code MP4 tracks carry. */
export const translationLanguages: ReadonlyArray<{ code: string; name: string; iso3: string }> = [
  { code: "es", name: "Spanish", iso3: "spa" },
  { code: "fr", name: "French", iso3: "fra" },
  { code: "de", name: "German", iso3: "deu" },
  { code: "pt", name: "Portuguese", iso3: "por" },
  { code: "it", name: "Italian", iso3: "ita" },
  { code: "nl", name: "Dutch", iso3: "nld" },
  { code: "hi", name: "Hindi", iso3: "hin" },
  { code: "ja", name: "Japanese", iso3: "jpn" },
  { code: "ko", name: "Korean", iso3: "kor" },
  { code: "zh", name: "Chinese", iso3: "zho" },
  { code: "ar", name: "Arabic", iso3: "ara" },
  { code: "ru", name: "Russian", iso3: "rus" },
  { code: "tr", name: "Turkish", iso3: "tur" },
  { code: "pl", name: "Polish", iso3: "pol" },
  { code: "id", name: "Indonesian", iso3: "ind" },
  { code: "vi", name: "Vietnamese", iso3: "vie" },
  { code: "uk", name: "Ukrainian", iso3: "ukr" },
  { code: "sv", name: "Swedish", iso3: "swe" },
  { code: "en", name: "English", iso3: "eng" }
];

/** Burned-in lines wider than this wrap onto a second line. */
export const burnInLineLimit = 42;
/** The most lines one translate_subtitles call may carry. */
export const maxTranslationLinesPerCall = 200;

export function isLanguageCode(value: unknown): value is string {
  return typeof value === "string" && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(value);
}

export function getLanguageName(code: string | null | undefined): string | null {
  if (!code) return null;
  const base = code.split("-")[0];
  return translationLanguages.find((language) => language.code === code || language.code === base)?.name ?? code;
}

/** Three-letter code for MP4 / MKV stream metadata; "und" when unknown. */
export function getIso3Language(code: string | null | undefined): string {
  if (!code) return "und";
  const base = code.split("-")[0];
  return translationLanguages.find((language) => language.code === base)?.iso3 ?? (/^[a-z]{3}$/.test(base) ? base : "und");
}

/** Width as shown on screen: CJK and other full-width characters take two columns. */
export function getTextWidth(text: string): number {
  let width = 0;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    const wide = (code >= 0x1100 && code <= 0x115f) || (code >= 0x2e80 && code <= 0xa4cf)
      || (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff)
      || (code >= 0xfe30 && code <= 0xfe4f) || (code >= 0xff00 && code <= 0xff60)
      || (code >= 0xffe0 && code <= 0xffe6) || (code >= 0x20000 && code <= 0x3fffd);
    width += wide ? 2 : 1;
  }
  return width;
}

/** Ids of translated lines that would wrap when burned in. */
export function findLongLines(subtitles: SubtitleSegment[], translation: SubtitleTranslation): string[] {
  return subtitles
    .filter((subtitle) => {
      const text = translation.lines[subtitle.id];
      return typeof text === "string" && text.split("\n").some((line) => getTextWidth(line.trim()) > burnInLineLimit);
    })
    .map((subtitle) => subtitle.id);
}

/** Original lines this translation has no text for yet. */
export function countUntranslated(subtitles: SubtitleSegment[], translation: SubtitleTranslation): number {
  return subtitles.filter((subtitle) => !translation.lines[subtitle.id]?.trim()).length;
}

/**
 * The subtitles as shown in one language, on the original timing. A line
 * without a translation keeps its original text; word timings only fit the
 * original, so translated lines drop them.
 */
export function getSubtitlesInLanguage(
  subtitles: SubtitleSegment[],
  translations: SubtitleTranslation[] | undefined,
  language: string | null | undefined
): SubtitleSegment[] {
  const translation = language ? translations?.find((item) => item.language === language) : undefined;
  if (!translation) return subtitles;
  return subtitles.map((subtitle) => {
    const text = translation.lines[subtitle.id]?.trim();
    if (!text) return subtitle;
    const { words: _words, ...rest } = subtitle;
    return { ...rest, text };
  });
}

export function isSubtitleTranslation(value: unknown): value is SubtitleTranslation {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<SubtitleTranslation>;
  return isLanguageCode(candidate.language)
    && typeof candidate.name === "string" && candidate.name.length > 0 && candidate.name.length <= 60
    && !!candidate.lines && typeof candidate.lines === "object" && !Array.isArray(candidate.lines)
    && Object.entries(candidate.lines).every(([id, text]) => id.length > 0 && typeof text === "string" && text.length <= 1000);
}
