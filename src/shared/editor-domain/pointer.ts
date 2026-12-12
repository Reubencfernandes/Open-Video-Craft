/**
 * Pointer, clicks and shortcuts recorded beside the screen (pointer.json in the
 * project folder), and what the editor makes of them: click effects, shortcut
 * pills and zooms that follow the clicks. Times in the file are seconds of the
 * screen recording; positions are percent of the recorded screen.
 */
import { getRecordingPieces, sourceToTimeline } from "./transcript";
import type { CursorSettings, EditorStateSnapshot, ShapeOverlay, TimelineSegment, ZoomEffect } from "./types";

export const pointerFileName = "pointer.json";

export type PointerButton = "left" | "right" | "middle";

export interface PointerClick { time: number; x: number; y: number; button: PointerButton }
export interface PointerShortcut { time: number; combo: string }

export interface PointerRecording {
  schemaVersion: 1;
  /** A whole screen maps positions onto the video; a window recording has none. */
  area: "screen" | "window";
  /** [seconds, x %, y %], sampled while the pointer moves. */
  moves: Array<[number, number, number]>;
  clicks: PointerClick[];
  shortcuts: PointerShortcut[];
  /** Clicks and shortcuts need the input helper; positions don't. */
  capturedClicks: boolean;
  capturedShortcuts: boolean;
}

export const defaultCursorSettings: CursorSettings = { clickEffect: "off", clickColor: "#3b82f6", showShortcuts: false };
export const clickEffectSeconds = 0.5;
export const shortcutSeconds = 1.2;
export const clickZoomPrefix = "click-zoom-";
export const clickZoomDepths = [1.5, 2, 2.5] as const;
export type ClickZoomDepth = (typeof clickZoomDepths)[number];

const hexColor = /^#[0-9a-f]{6}$/i;
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const percent = (value: unknown) => finite(value) && value >= 0 && value <= 100;

export function isCursorSettings(value: unknown): value is CursorSettings {
  if (!value || typeof value !== "object") return false;
  const settings = value as Partial<CursorSettings>;
  return (
    (settings.clickEffect === "ripple" || settings.clickEffect === "ring" || settings.clickEffect === "off") &&
    typeof settings.clickColor === "string" && hexColor.test(settings.clickColor) &&
    typeof settings.showShortcuts === "boolean"
  );
}

export function isPointerRecording(value: unknown): value is PointerRecording {
  if (!value || typeof value !== "object") return false;
  const recording = value as Partial<PointerRecording>;
  return (
    recording.schemaVersion === 1 &&
    (recording.area === "screen" || recording.area === "window") &&
    Array.isArray(recording.moves) &&
    recording.moves.every((move) => Array.isArray(move) && move.length === 3 && finite(move[0]) && move[0] >= 0 && percent(move[1]) && percent(move[2])) &&
    Array.isArray(recording.clicks) &&
    recording.clicks.every((click) => click && finite(click.time) && click.time >= 0 && percent(click.x) && percent(click.y) &&
      (click.button === "left" || click.button === "right" || click.button === "middle")) &&
    Array.isArray(recording.shortcuts) &&
    recording.shortcuts.every((shortcut) => shortcut && finite(shortcut.time) && shortcut.time >= 0 &&
      typeof shortcut.combo === "string" && shortcut.combo.length > 0 && shortcut.combo.length <= 40) &&
    typeof recording.capturedClicks === "boolean" &&
    typeof recording.capturedShortcuts === "boolean"
  );
}

/** The project's screen recording as a timeline item id. */
export function getScreenItemId(projectId: string): string {
  return `${projectId}:screen`;
}

/** Clicks where they play on the timeline; clicks in cut parts are dropped. */
export function getTimelineClicks(
  segments: readonly TimelineSegment[],
  recording: PointerRecording,
  itemId: string
): PointerClick[] {
  const pieces = getRecordingPieces(segments, itemId);
  return recording.clicks
    .map((click) => {
      const placed = sourceToTimeline(pieces, click.time);
      return placed ? { ...click, time: round(placed.at) } : null;
    })
    .filter((click): click is PointerClick => click !== null)
    .sort((a, b) => a.time - b.time);
}

/** Where the pointer was over time, clicks included, in timeline seconds and percent of the screen. */
export function getTimelinePointerPositions(
  segments: readonly TimelineSegment[],
  recording: PointerRecording,
  itemId: string
): Array<{ time: number; x: number; y: number; click: boolean }> {
  const pieces = getRecordingPieces(segments, itemId);
  const raw = [
    ...recording.moves.map(([time, x, y]) => ({ time, x, y, click: false })),
    ...recording.clicks.map((click) => ({ time: click.time, x: click.x, y: click.y, click: true }))
  ];
  return raw
    .map((position) => {
      const placed = sourceToTimeline(pieces, position.time);
      return placed ? { ...position, time: round(placed.at) } : null;
    })
    .filter((position): position is { time: number; x: number; y: number; click: boolean } => position !== null)
    .sort((a, b) => a.time - b.time);
}

/** Shortcut pills on the timeline: each shows for 1.2 s, or until the next one. */
export function getTimelineShortcuts(
  segments: readonly TimelineSegment[],
  recording: PointerRecording,
  itemId: string
): Array<{ start: number; end: number; combo: string }> {
  const pieces = getRecordingPieces(segments, itemId);
  const placed = recording.shortcuts
    .map((shortcut) => {
      const at = sourceToTimeline(pieces, shortcut.time);
      return at ? { start: round(at.at), combo: shortcut.combo, pieceEnd: at.piece.end } : null;
    })
    .filter((item): item is { start: number; combo: string; pieceEnd: number } => item !== null)
    .sort((a, b) => a.start - b.start);
  return placed.map((item, index) => ({
    start: item.start,
    end: round(Math.min(item.start + shortcutSeconds, placed[index + 1]?.start ?? Infinity, item.pieceEnd)),
    combo: item.combo
  })).filter((item) => item.end - item.start > 0.05);
}

/**
 * Zooms that follow the clicks. Clicks close in time and place share one zoom;
 * each starts a little before its first click and holds a little after its
 * last. Zooms the user placed by hand are left alone, and click zooms never
 * overlap them.
 */
export function planClickZooms(
  clicks: readonly PointerClick[],
  duration: number,
  existing: readonly ZoomEffect[],
  depth: number
): ZoomEffect[] {
  const lead = 0.6;
  const hold = 1.8;
  const sameGroupGap = 2.5;
  const sameGroupDistance = 25;
  const groups: PointerClick[][] = [];
  for (const click of clicks) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    if (group && last && click.time - last.time <= sameGroupGap &&
      Math.hypot(click.x - last.x, click.y - last.y) <= sameGroupDistance) {
      group.push(click);
    } else {
      groups.push([click]);
    }
  }
  const manual = existing.filter((zoom) => !zoom.id.startsWith(clickZoomPrefix));
  const planned: ZoomEffect[] = [];
  for (const group of groups) {
    let start = Math.max(0, group[0].time - lead);
    let end = Math.min(duration, group.at(-1)!.time + hold);
    const previous = planned.at(-1);
    if (previous && start < previous.end) start = previous.end;
    if (end - start < 1) continue;
    if (manual.some((zoom) => zoom.start < end && zoom.end > start)) continue;
    const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
    planned.push({
      id: `${clickZoomPrefix}${planned.length + 1}`,
      start: round(start),
      end: round(end),
      speed: "medium",
      easing: "ease-in-out",
      scale: depth,
      targetX: round(clampPercent(average(group.map((click) => click.x)))),
      targetY: round(clampPercent(average(group.map((click) => click.y))))
    });
  }
  return planned;
}

/**
 * A shortcut pill as a callout in the lower middle of the frame (percent of
 * the frame), above where subtitles sit, so the export draws it like any
 * callout. The preview uses the same box.
 */
export function getShortcutPill(shortcut: { start: number; end: number; combo: string }, index: number): ShapeOverlay {
  const width = Math.min(60, Math.max(10, shortcut.combo.length * 1.55 + 5));
  const height = 7;
  return {
    id: `shortcut-${index + 1}`,
    kind: "callout",
    start: shortcut.start,
    end: shortcut.end,
    x: round(50 - width / 2),
    y: 74,
    width: round(width),
    height,
    color: "#111111",
    lineWidth: 2,
    animation: "pop",
    text: shortcut.combo
  };
}

/** For the assistant: what the pointer did, in timeline time. */
export function describePointerEvents(
  state: Pick<EditorStateSnapshot, "timelineSegments" | "zoomEffects">,
  recording: PointerRecording | null,
  itemId: string
): Record<string, unknown> {
  if (!recording) {
    return { available: false, note: "This recording has no pointer data. Recordings made with this version save it beside the screen." };
  }
  const clicks = getTimelineClicks(state.timelineSegments, recording, itemId);
  const shortcuts = getTimelineShortcuts(state.timelineSegments, recording, itemId);
  return {
    available: true,
    area: recording.area,
    capturedClicks: recording.capturedClicks,
    capturedShortcuts: recording.capturedShortcuts,
    clicks: clicks.slice(0, 300).map((click) => ({ time: click.time, x: click.x, y: click.y, button: click.button })),
    shortcuts: shortcuts.slice(0, 300).map((shortcut) => ({ time: shortcut.start, combo: shortcut.combo })),
    pointerSamples: recording.moves.length,
    clickZooms: state.zoomEffects.filter((zoom) => zoom.id.startsWith(clickZoomPrefix)).map((zoom) => zoom.id),
    note: recording.capturedClicks
      ? recording.area === "window"
        ? "A window was recorded, so click positions are not known; click zooms aim at the centre."
        : "Positions are percent of the screen video."
      : "Clicks and shortcuts were not captured (the input helper was not available), only pointer positions."
  };
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
