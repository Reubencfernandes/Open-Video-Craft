/**
 * Records the pointer beside the screen while recording: positions always
 * (Electron can read them on every platform), clicks and key combos only when
 * the optional input helper (uiohook-napi) is installed. Times are seconds of
 * the screen recording, with pauses taken out, so they line up with
 * screen.webm. Saved as pointer.json in the project folder.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  isPointerRecording,
  pointerFileName,
  type PointerButton,
  type PointerClick,
  type PointerRecording,
  type PointerShortcut
} from "../shared/editor-domain";

type Rect = { x: number; y: number; width: number; height: number };

export interface InputHookHandle {
  stop(): void;
}

export interface InputHookEvents {
  onMouseDown(button: PointerButton): void;
  /** Left out when shortcuts are off: the keyboard isn't listened to at all. */
  onShortcut?: (combo: string) => void;
}

export type StartInputHook = (events: InputHookEvents) => InputHookHandle | null;

export async function readPointerRecording(rootPath: string): Promise<PointerRecording | null> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(path.join(rootPath, pointerFileName), "utf8"));
    return isPointerRecording(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function writePointerRecording(rootPath: string, recording: PointerRecording): Promise<void> {
  const target = path.join(rootPath, pointerFileName);
  const temporary = `${target}.${process.pid}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(recording), "utf8");
  await fs.rename(temporary, target);
}

export class PointerRecorder {
  private readonly moves: Array<[number, number, number]> = [];
  private readonly clicks: PointerClick[] = [];
  private readonly shortcuts: PointerShortcut[] = [];
  private activeMs = 0;
  private segmentStartedAt: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private hook: InputHookHandle | null = null;
  private last: { x: number; y: number } | null = null;
  private stopped = false;

  constructor(private readonly options: {
    /** The recorded display in screen coordinates; null for a window recording. */
    bounds: Rect | null;
    getCursor: () => { x: number; y: number };
    captureShortcuts: boolean;
    startInputHook?: StartInputHook;
    now?: () => number;
    intervalMs?: number;
  }) {}

  /** Starts the clock: call it when the screen recorder starts writing. */
  start(): void {
    if (this.stopped || this.segmentStartedAt !== null) return;
    this.segmentStartedAt = this.now();
    this.sample();
    this.timer = setInterval(() => this.sample(), this.options.intervalMs ?? 33);
    this.hook ??= this.options.startInputHook?.({
      onMouseDown: (button) => this.click(button),
      onShortcut: this.options.captureShortcuts ? (combo) => this.shortcut(combo) : undefined
    }) ?? null;
  }

  pause(): void {
    if (this.segmentStartedAt === null) return;
    this.activeMs += this.now() - this.segmentStartedAt;
    this.segmentStartedAt = null;
  }

  resume(): void {
    if (this.stopped || this.segmentStartedAt !== null) return;
    this.segmentStartedAt = this.now();
  }

  stop(): PointerRecording {
    this.pause();
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const capturedInput = this.hook !== null;
    this.hook?.stop();
    this.hook = null;
    return {
      schemaVersion: 1,
      area: this.options.bounds ? "screen" : "window",
      moves: this.moves,
      clicks: this.clicks,
      shortcuts: this.shortcuts,
      capturedClicks: capturedInput,
      capturedShortcuts: capturedInput && this.options.captureShortcuts
    };
  }

  /** Recording seconds now, or null while paused. */
  private time(): number | null {
    if (this.segmentStartedAt === null) return null;
    return round((this.activeMs + this.now() - this.segmentStartedAt) / 1000, 3);
  }

  private sample(): void {
    const time = this.time();
    const point = this.toPercent(this.options.getCursor());
    if (time === null || !point) return;
    if (this.last && Math.abs(point.x - this.last.x) < 0.05 && Math.abs(point.y - this.last.y) < 0.05) return;
    this.last = point;
    this.moves.push([time, point.x, point.y]);
  }

  private click(button: PointerButton): void {
    const time = this.time();
    if (time === null) return;
    // A window recording has no known place for the click: its zoom aims at the centre.
    const point = this.options.bounds ? this.toPercent(this.options.getCursor()) : { x: 50, y: 50 };
    if (!point) return;
    this.clicks.push({ time, x: point.x, y: point.y, button });
  }

  private shortcut(combo: string): void {
    const time = this.time();
    if (time === null || !this.options.captureShortcuts) return;
    this.shortcuts.push({ time, combo });
  }

  /** Percent of the recorded display, or null when the pointer is on another screen. */
  private toPercent(point: { x: number; y: number }): { x: number; y: number } | null {
    const bounds = this.options.bounds;
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null;
    const x = (point.x - bounds.x) / bounds.width * 100;
    const y = (point.y - bounds.y) / bounds.height * 100;
    if (x < 0 || x > 100 || y < 0 || y > 100) return null;
    return { x: round(x, 2), y: round(y, 2) };
  }

  private now(): number {
    return this.options.now?.() ?? performance.now();
  }
}

const modifierKeys = new Set(["Ctrl", "CtrlRight", "Shift", "ShiftRight", "Alt", "AltRight", "Meta", "MetaRight", "CapsLock"]);
const nonTypingKeys = new Set([
  "Tab", "Enter", "Escape", "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown",
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
  ...Array.from({ length: 24 }, (_, index) => `F${index + 1}`)
]);
const keyLabels: Record<string, string> = {
  ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Escape: "Esc", Delete: "Del",
  PageUp: "Page Up", PageDown: "Page Down", Space: "Space", Backspace: "Backspace", Enter: "Enter", Tab: "Tab",
  Semicolon: ";", Equal: "=", Comma: ",", Minus: "-", Period: ".", Slash: "/", Backquote: "`",
  BracketLeft: "[", Backslash: "\\", BracketRight: "]", Quote: "'"
};

/**
 * A key press as a shortcut pill ("Ctrl + Shift + P"), or null for anything
 * that could be typing. Only combos with Ctrl, Alt or ⌘ count, plus Shift with
 * a key that types nothing (Shift + Tab); Shift + a letter is just a capital.
 */
export function describeShortcut(
  key: string,
  modifiers: { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean },
  platform: NodeJS.Platform = process.platform
): string | null {
  if (!key || modifierKeys.has(key)) return null;
  const command = modifiers.ctrl || modifiers.alt || modifiers.meta;
  if (!command && !(modifiers.shift && nonTypingKeys.has(key))) return null;
  const mac = platform === "darwin";
  const parts = [
    modifiers.ctrl ? (mac ? "⌃" : "Ctrl") : null,
    modifiers.alt ? (mac ? "⌥" : "Alt") : null,
    modifiers.shift ? (mac ? "⇧" : "Shift") : null,
    modifiers.meta ? (mac ? "⌘" : "Win") : null,
    keyLabels[key] ?? (key.length === 1 ? key.toUpperCase() : key)
  ].filter((part): part is string => part !== null);
  return parts.join(" + ");
}

/**
 * Starts the optional input helper. Returns null when it isn't installed or
 * can't start (macOS needs Accessibility permission), in which case only
 * pointer positions are recorded.
 */
export const startUiohookInput: StartInputHook = (events) => {
  type KeyEvent = { keycode: number; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean };
  type MouseEvent = { button: unknown };
  type Hook = {
    on(event: "mousedown", listener: (event: MouseEvent) => void): void;
    on(event: "keydown", listener: (event: KeyEvent) => void): void;
    removeListener(event: string, listener: (...args: never[]) => void): void;
    start(): void;
    stop(): void;
  };
  let module: { uIOhook: Hook; UiohookKey: Record<string, number> };
  try {
    // Loaded lazily so the app still runs if the native module is missing.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    module = require("uiohook-napi") as typeof module;
  } catch {
    return null;
  }
  const names = new Map(Object.entries(module.UiohookKey).map(([name, code]) => [code, name]));
  const onMouseDown = (event: MouseEvent) =>
    events.onMouseDown(event.button === 2 ? "right" : event.button === 3 ? "middle" : "left");
  const onShortcut = events.onShortcut;
  const onKeyDown = (event: KeyEvent) => {
    const combo = describeShortcut(names.get(event.keycode) ?? "", {
      ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey
    });
    if (combo) onShortcut?.(combo);
  };
  try {
    module.uIOhook.on("mousedown", onMouseDown);
    if (onShortcut) module.uIOhook.on("keydown", onKeyDown);
    module.uIOhook.start();
  } catch {
    return null;
  }
  return {
    stop() {
      module.uIOhook.removeListener("mousedown", onMouseDown as (...args: never[]) => void);
      module.uIOhook.removeListener("keydown", onKeyDown as (...args: never[]) => void);
      try {
        module.uIOhook.stop();
      } catch {
        // Already stopped.
      }
    }
  };
};

function round(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}
