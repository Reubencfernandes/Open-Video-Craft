/**
 * Markers and chapters: markers are flags on the timeline; the ones marked as
 * chapters become chapters in the exported file and in the YouTube list.
 *
 * YouTube's rules: the first chapter starts at 0:00, there are at least three,
 * and each one lasts 10 seconds or more.
 */
import type { TimelineMarker } from "./types";

export interface Chapter {
  start: number;
  end: number;
  title: string;
}

export interface ChapterCheck {
  ok: boolean;
  message: string;
}

export const minimumYouTubeChapters = 3;
export const minimumYouTubeChapterSeconds = 10;
/** A chapter marker this close to the start counts as starting at 0:00. */
const startTolerance = 0.5;

/** Chapter markers in time order, each running until the next one or the end. */
export function getChapters(markers: readonly TimelineMarker[] | undefined, duration: number): Chapter[] {
  const starts = (markers ?? [])
    .filter((marker) => marker.chapter && marker.time < duration)
    .sort((a, b) => a.time - b.time);
  return starts.map((marker, index) => ({
    start: marker.time <= startTolerance ? 0 : marker.time,
    end: index + 1 < starts.length ? starts[index + 1].time : duration,
    title: marker.title.trim() || `Chapter ${index + 1}`
  }));
}

export function checkYouTubeChapters(chapters: readonly Chapter[]): ChapterCheck {
  if (chapters.length < minimumYouTubeChapters) {
    const missing = minimumYouTubeChapters - chapters.length;
    return {
      ok: false,
      message: `YouTube needs at least ${minimumYouTubeChapters} chapters. Turn on ${missing} more.`
    };
  }
  if (chapters[0].start > 0) {
    return { ok: false, message: "The first chapter has to start at 0:00. Add a marker at the very start." };
  }
  const short = chapters.find((chapter) => chapter.end - chapter.start < minimumYouTubeChapterSeconds);
  if (short) {
    return {
      ok: false,
      message: `“${short.title}” is only ${Math.round(short.end - short.start)} s long. YouTube needs ${minimumYouTubeChapterSeconds} s or more per chapter.`
    };
  }
  return {
    ok: true,
    message: `Ready for YouTube: ${chapters.length} chapters, first at 0:00, all ${minimumYouTubeChapterSeconds} s or longer.`
  };
}

/** "0:00 Intro" lines, ready to paste into a YouTube description. */
export function formatChapterList(chapters: readonly Chapter[]): string {
  const long = chapters.some((chapter) => chapter.start >= 3600);
  return chapters.map((chapter) => `${formatChapterTime(chapter.start, long)} ${chapter.title}`).join("\n");
}

/** "1:24", or "1:02:05" past an hour. */
export function formatChapterTime(seconds: number, withHours = seconds >= 3600): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return withHours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

/** An FFMETADATA file with one [CHAPTER] block per chapter, times in milliseconds. */
export function createChapterMetadata(chapters: readonly Chapter[]): string {
  const blocks = chapters
    .filter((chapter) => chapter.end > chapter.start)
    .map((chapter) => [
      "[CHAPTER]",
      "TIMEBASE=1/1000",
      `START=${Math.round(chapter.start * 1000)}`,
      `END=${Math.round(chapter.end * 1000)}`,
      `title=${escapeMetadata(chapter.title)}`
    ].join("\n"));
  return `;FFMETADATA1\n${blocks.join("\n")}\n`;
}

function escapeMetadata(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/([=;#\\])/g, "\\$1");
}
