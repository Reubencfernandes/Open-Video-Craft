import { execFile } from "node:child_process";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rasterizeClick } from "../src/main/click-raster";
import { ClickEffectLayer } from "../src/renderer/editor/ClickEffectLayer";
import { CursorPanel, type CursorPanelProps } from "../src/renderer/editor/panels/CursorPanel";
import { exportEditorProjectToPath } from "../src/main/composition-export";
import { placeClick, resolveFfmpegPath } from "../src/main/ffmpeg";
import { describeShortcut, PointerRecorder, readPointerRecording, writePointerRecording } from "../src/main/pointer-recorder";
import {
  applyEditorOperations,
  createDefaultEditorState,
  describePointerEvents,
  getShortcutPill,
  getTimelineClicks,
  getTimelineShortcuts,
  isPointerRecording,
  planClickZooms,
  defaultCursorSettings,
  validateEditorStateSnapshot
} from "../src/shared/editor-domain";
import type { EditorStateSnapshot, PointerRecording, TimelineSegment } from "../src/shared/editor-domain";
import type { EditorProjectStateFile, ProjectFile } from "../src/shared/types";

const exec = promisify(execFile);

const recording: PointerRecording = {
  schemaVersion: 1,
  area: "screen",
  moves: [[0, 10, 10], [1, 20, 20]],
  clicks: [
    { time: 1, x: 20, y: 30, button: "left" },
    { time: 2, x: 22, y: 31, button: "left" },
    { time: 6, x: 80, y: 70, button: "right" },
    { time: 12, x: 50, y: 50, button: "left" }
  ],
  shortcuts: [{ time: 3, combo: "Ctrl + K" }, { time: 3.5, combo: "Ctrl + Shift + P" }, { time: 12.5, combo: "Ctrl + S" }],
  capturedClicks: true,
  capturedShortcuts: true
};

/** The screen plays 0–10 s of the recording, then a cut, then 11–14 s. */
const segments: TimelineSegment[] = [
  { id: "a", itemId: "p:screen", track: "video", lane: 0, start: 0, end: 10, sourceStart: 0 },
  { id: "b", itemId: "p:screen", track: "video", lane: 0, start: 10, end: 13, sourceStart: 11 }
];

/** The screen fills the frame (no background), so positions read straight off the picture. */
function stateWith(timelineSegments = segments): EditorStateSnapshot {
  return { ...createDefaultEditorState(), layoutMode: "bubble-fill", videoCornerStyle: "flat", timelineSegments };
}

describe("recording the pointer", () => {
  it("times positions and clicks in recording seconds, without pauses", () => {
    let now = 0;
    let cursor = { x: 1920 + 960, y: 540 };
    let hook: { onMouseDown(button: "left" | "right" | "middle"): void; onShortcut?: (combo: string) => void } | null = null;
    const recorder = new PointerRecorder({
      bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
      getCursor: () => cursor,
      captureShortcuts: false,
      now: () => now,
      intervalMs: 60_000,
      startInputHook: (events) => {
        hook = events;
        return { stop: () => undefined };
      }
    });
    recorder.start();
    expect(hook!.onShortcut).toBeUndefined();
    now = 1500;
    cursor = { x: 1920 + 480, y: 270 };
    hook!.onMouseDown("left");
    recorder.pause();
    now = 9000;
    hook!.onMouseDown("left");
    recorder.resume();
    now = 10_000;
    cursor = { x: 100, y: 100 };
    hook!.onMouseDown("right");
    const saved = recorder.stop();
    expect(isPointerRecording(saved)).toBe(true);
    expect(saved.moves).toEqual([[0, 50, 50]]);
    // 1.5 s in; the paused click is dropped; 1.5 + 1 s later the pointer is on another screen.
    expect(saved.clicks).toEqual([{ time: 1.5, x: 25, y: 25, button: "left" }]);
    expect(saved).toMatchObject({ area: "screen", capturedClicks: true, capturedShortcuts: false });
  });

  it("keeps positions only without the input helper, and click times for a window", () => {
    const plain = new PointerRecorder({ bounds: null, getCursor: () => ({ x: 0, y: 0 }), captureShortcuts: true, now: () => 0, intervalMs: 60_000 });
    plain.start();
    expect(plain.stop()).toMatchObject({ area: "window", moves: [], capturedClicks: false, capturedShortcuts: false });
  });

  it("shows only combos, never typing", () => {
    const none = { ctrl: false, alt: false, shift: false, meta: false };
    expect(describeShortcut("K", { ...none, ctrl: true }, "win32")).toBe("Ctrl + K");
    expect(describeShortcut("P", { ...none, ctrl: true, shift: true }, "win32")).toBe("Ctrl + Shift + P");
    expect(describeShortcut("K", { ...none, meta: true }, "darwin")).toBe("⌘ + K");
    expect(describeShortcut("Tab", { ...none, shift: true }, "win32")).toBe("Shift + Tab");
    expect(describeShortcut("ArrowLeft", { ...none, alt: true }, "win32")).toBe("Alt + ←");
    expect(describeShortcut("A", { ...none, shift: true }, "win32")).toBeNull();
    expect(describeShortcut("A", none, "win32")).toBeNull();
    expect(describeShortcut("Ctrl", { ...none, ctrl: true }, "win32")).toBeNull();
  });

  it("saves and reads pointer.json, ignoring a broken file", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-pointer-"));
    try {
      expect(await readPointerRecording(directory)).toBeNull();
      await writePointerRecording(directory, recording);
      expect(await readPointerRecording(directory)).toEqual(recording);
      await fs.writeFile(path.join(directory, "pointer.json"), JSON.stringify({ ...recording, clicks: [{ time: -1 }] }));
      expect(await readPointerRecording(directory)).toBeNull();
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
});

describe("clicks and shortcuts on the timeline", () => {
  it("follows the recording through cuts", () => {
    // 6 s stays at 6 s; 12 s of the recording plays at 11 s; nothing at 10–11 s.
    expect(getTimelineClicks(segments, recording, "p:screen").map((click) => click.time)).toEqual([1, 2, 6, 11]);
    expect(getTimelineShortcuts(segments, recording, "p:screen")).toEqual([
      { start: 3, end: 3.5, combo: "Ctrl + K" },
      { start: 3.5, end: 4.7, combo: "Ctrl + Shift + P" },
      { start: 11.5, end: 12.7, combo: "Ctrl + S" }
    ]);
    expect(getTimelineClicks(segments, recording, "other")).toEqual([]);
  });

  it("groups nearby clicks into one zoom and leaves hand-placed zooms alone", () => {
    const clicks = getTimelineClicks(segments, recording, "p:screen");
    expect(planClickZooms(clicks, 13, [], 2)).toEqual([
      { id: "click-zoom-1", start: 0.4, end: 3.8, speed: "medium", easing: "ease-in-out", scale: 2, targetX: 21, targetY: 30.5 },
      { id: "click-zoom-2", start: 5.4, end: 7.8, speed: "medium", easing: "ease-in-out", scale: 2, targetX: 80, targetY: 70 },
      { id: "click-zoom-3", start: 10.4, end: 12.8, speed: "medium", easing: "ease-in-out", scale: 2, targetX: 50, targetY: 50 }
    ]);
    const manual = [{ id: "mine", start: 5, end: 9, speed: "slow" as const, scale: 1.5, targetX: 50, targetY: 50 }];
    expect(planClickZooms(clicks, 13, manual, 2).map((zoom) => zoom.id)).toEqual(["click-zoom-1", "click-zoom-2"]);
  });

  it("makes a shortcut pill a callout at the bottom of the frame", () => {
    expect(getShortcutPill({ start: 3, end: 4, combo: "Ctrl + K" }, 0)).toMatchObject({
      id: "shortcut-1", kind: "callout", start: 3, end: 4, y: 74, height: 7, text: "Ctrl + K", color: "#111111"
    });
    const pill = getShortcutPill({ start: 3, end: 4, combo: "Ctrl + K" }, 0);
    expect(pill.x + pill.width / 2).toBeCloseTo(50);
  });
});

describe("cursor operations", () => {
  it("sets click effects and shortcut pills", () => {
    const state = applyEditorOperations(stateWith(), [{ type: "set_cursor", clickEffect: "ring", clickColor: "#FF0000" }]).state;
    expect(state.cursor).toEqual({ clickEffect: "ring", clickColor: "#ff0000", showShortcuts: false });
    const next = applyEditorOperations(state, [{ type: "set_cursor", showShortcuts: true }]).state;
    expect(next.cursor).toEqual({ clickEffect: "ring", clickColor: "#ff0000", showShortcuts: true });
    expect(validateEditorStateSnapshot(next)).toBe(true);
    expect(validateEditorStateSnapshot({ ...next, cursor: { clickEffect: "sparkle", clickColor: "#fff", showShortcuts: true } } as unknown as EditorStateSnapshot)).toBe(false);
  });

  it("zooms on clicks, replacing earlier click zooms only", () => {
    const pointer = { recording, itemId: "p:screen" };
    const manual = applyEditorOperations(stateWith(), [{
      type: "set_zoom", id: "mine", start: 5, end: 9, speed: "slow", scale: 1.5, targetX: 50, targetY: 50
    }]).state;
    const first = applyEditorOperations(manual, [{ type: "zoom_on_clicks", depth: 2 }], { pointer }).state;
    // The click at 6 s falls inside the hand-placed zoom, so it gets none.
    expect(first.zoomEffects.map((zoom) => zoom.id)).toEqual(["click-zoom-1", "mine", "click-zoom-2"]);
    const deeper = applyEditorOperations(first, [{ type: "zoom_on_clicks", depth: 2.5 }], { pointer }).state;
    expect(deeper.zoomEffects.map((zoom) => [zoom.id, zoom.scale])).toEqual([["click-zoom-1", 2.5], ["mine", 1.5], ["click-zoom-2", 2.5]]);
    expect(describePointerEvents(deeper, recording, "p:screen")).toMatchObject({
      available: true, capturedClicks: true, clickZooms: ["click-zoom-1", "click-zoom-2"]
    });
  });

  it("explains why it can't zoom", () => {
    const zoom = { type: "zoom_on_clicks" as const, depth: 2 as const };
    expect(() => applyEditorOperations(stateWith(), [zoom])).toThrow(/no pointer data/);
    expect(() => applyEditorOperations(stateWith(), [zoom], { pointer: { recording: { ...recording, capturedClicks: false }, itemId: "p:screen" } }))
      .toThrow(/input helper/);
    expect(() => applyEditorOperations(stateWith(), [zoom], { pointer: { recording, itemId: "other" } })).toThrow(/still on the timeline/);
    expect(describePointerEvents(stateWith(), null, "p:screen")).toMatchObject({ available: false });
  });
});

describe("click effects in a real export", () => {
  let directory = "";
  let root = "";
  const project = { id: "p", tracks: { screen: { path: "media/screen.mp4" } } } as unknown as ProjectFile;
  const exportWith = (name: string, state: EditorStateSnapshot) => exportEditorProjectToPath({
    rootPath: root, project, outputPath: path.join(directory, name), format: "mp4", resolution: "720p",
    subtitleMode: "none", chapters: false,
    document: { imports: [], state } as unknown as EditorProjectStateFile
  });
  const pixelAt = async (file: string, time: number, x: number, y: number) => {
    const { stdout } = await exec(resolveFfmpegPath(), [
      "-v", "error", "-ss", String(time), "-i", path.join(directory, file), "-frames:v", "1",
      "-vf", `format=rgb24,crop=1:1:${x}:${y}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"
    ], { encoding: "buffer" });
    return [...stdout];
  };

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "ovc-cursor-test-"));
    root = path.join(directory, "project");
    await fs.mkdir(path.join(root, "media"), { recursive: true });
    await exec(resolveFfmpegPath(), [
      "-y", "-f", "lavfi", "-i", "color=c=0x202020:s=640x360:r=30:d=3", "-pix_fmt", "yuv420p", path.join(root, "media", "screen.mp4")
    ]);
    await writePointerRecording(root, {
      ...recording,
      clicks: [{ time: 1, x: 25, y: 50, button: "left" }],
      shortcuts: [{ time: 1, combo: "Ctrl + K" }]
    });
  }, 60_000);

  afterAll(async () => {
    if (directory) await fs.rm(directory, { recursive: true, force: true });
  });

  it("draws the ripple where the click was, while it lasts, and the shortcut pill", async () => {
    const base = stateWith([{ id: "a", itemId: "p:screen", track: "video", lane: 0, start: 0, end: 3, sourceStart: 0 }]);
    await exportWith("plain.mp4", base);
    await exportWith("clicks.mp4", { ...base, cursor: { clickEffect: "ripple", clickColor: "#ff0000", showShortcuts: true } });
    // 720p: the click at 25 % / 50 % is at 320, 360. The ripple's disc is red at 0.15 s in.
    const center = placeClick({ time: 1, x: 25, y: 50, pictureAspect: 16 / 9 }, 1280, 720);
    expect(center).toEqual({ x: 320, y: 360 });
    const plain = await pixelAt("plain.mp4", 1.15, 320, 360);
    const clicked = await pixelAt("clicks.mp4", 1.15, 320, 360);
    expect(clicked[0] - plain[0]).toBeGreaterThan(30);
    // Gone once the effect is over.
    const after = await pixelAt("clicks.mp4", 2.5, 320, 360);
    expect(Math.abs(after[0] - plain[0])).toBeLessThan(8);
    // The pill: a dark box with light text near the bottom centre.
    const pill = getShortcutPill({ start: 1, end: 2.2, combo: "Ctrl + K" }, 0);
    const before = await pixelAt("clicks.mp4", 0.5, 640, Math.round((pill.y + pill.height / 2) / 100 * 720));
    const during = await pixelAt("clicks.mp4", 1.6, 640, Math.round((pill.y + pill.height / 2) / 100 * 720));
    expect(before).not.toEqual(during);
  }, 180_000);
});

describe("click effect frames", () => {
  it("fades out and grows a ring", () => {
    const start = rasterizeClick({ effect: "ring", color: "#3b82f6" }, 38, 0);
    const end = rasterizeClick({ effect: "ring", color: "#3b82f6" }, 38, 1);
    const alpha = (image: { rgba: Uint8Array }) => image.rgba.filter((_, index) => index % 4 === 3).reduce((sum, value) => sum + value, 0);
    expect(alpha(start)).toBeGreaterThan(0);
    expect(alpha(end)).toBe(0);
    // A ring is hollow; a ripple fills its middle.
    const middle = (image: { size: number; rgba: Uint8Array }) => image.rgba[(Math.floor(image.size / 2) * image.size + Math.floor(image.size / 2)) * 4 + 3];
    expect(middle(rasterizeClick({ effect: "ring", color: "#3b82f6" }, 38, 0.4))).toBe(0);
    expect(middle(rasterizeClick({ effect: "ripple", color: "#3b82f6" }, 38, 0.4))).toBeGreaterThan(0);
  });
});

describe("the Cursor tool", () => {
  const props = (patch: Partial<CursorPanelProps> = {}): CursorPanelProps => ({
    recording,
    loading: false,
    settings: defaultCursorSettings,
    clickCount: 4,
    shortcutCount: 3,
    clickZooms: [],
    error: null,
    onChange: () => undefined,
    onZoomOnClicks: () => undefined,
    onRemoveZooms: () => undefined,
    onSeek: () => undefined,
    ...patch
  });
  const render = (patch: Partial<CursorPanelProps> = {}) => renderToStaticMarkup(createElement(CursorPanel, props(patch)));

  it("explains when there is no pointer data", () => {
    const html = render({ recording: null });
    expect(html).toContain("data-cursor-empty");
    expect(html).toContain("No pointer data for this recording");
  });

  it("offers click effects, shortcuts and zooms when they were recorded", () => {
    const html = render({ settings: { ...defaultCursorSettings, clickEffect: "ripple" } });
    expect(html).toContain("4 clicks");
    expect(html).toContain("3 combos");
    expect(html).toMatch(/data-click-effect="ripple"[^>]*aria-checked="true"|aria-checked="true"[^>]*data-click-effect="ripple"/);
    expect(html).toContain("data-click-color");
    expect(html).not.toContain("data-cursor-positions-only");
    expect(html).not.toMatch(/data-click-effect="ring"[^>]*disabled/);
  });

  it("turns click controls off when only positions were recorded", () => {
    const html = render({ recording: { ...recording, capturedClicks: false, capturedShortcuts: false }, clickCount: 0 });
    expect(html).toContain("data-cursor-positions-only");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-click-effect="ripple"|<button[^>]*data-click-effect="ripple"[^>]*disabled=""/);
    expect(html).toContain("Shortcuts weren&#x27;t recorded for this video.");
  });

  it("lists click zooms for review", () => {
    const html = render({ clickZooms: [
      { id: "click-zoom-1", start: 12.4, end: 15, speed: "medium", easing: "ease-in-out", scale: 2, targetX: 50, targetY: 50 }
    ] });
    expect(html).toContain('data-click-zoom="click-zoom-1"');
    expect(html).toContain("00:12");
    expect(html).toContain("2.6 s");
    expect(html).toMatch(/aria-checked="true"[^>]*data-zoom-depth="2"|data-zoom-depth="2"[^>]*aria-checked="true"|role="radio" aria-checked="true" data-zoom-depth="2"/);
  });

  it("shows the effect only while a click is fresh", () => {
    const layer = (currentTime: number) => renderToStaticMarkup(createElement(ClickEffectLayer, {
      clicks: [{ time: 1, x: 25, y: 50 }], effect: "ring", color: "#ff0000", currentTime, screenStyle: {}
    }));
    expect(layer(0.9)).toBe("");
    expect(layer(1.2)).toContain('data-click-at="1.00"');
    expect(layer(1.6)).toBe("");
  });
});
