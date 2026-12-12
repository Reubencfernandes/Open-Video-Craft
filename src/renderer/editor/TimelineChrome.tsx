/**
 * Timeline chrome: bottom editing toolbar, time ruler, playhead, and the
 * right-click context menu.
 */
import {
  AudioLines,
  Check,
  ChevronRight,
  ClipboardPaste,
  Copy,
  RotateCcw,
  Maximize2,
  Minus,
  Plus,
  Redo2,
  Scissors,
  Trash2,
  Undo2
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { createTimelineTicks, formatSeconds } from "./utils";
import type { TimelineMarker } from "./types";

const toolbarButtonClassName =
  "grid size-8 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-neutral-400 transition hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-35";

/**
 * The timeline's bottom toolbar: undo / redo / split / delete on the left and
 * the horizontal time-axis zoom cluster on the right. The timecode readout
 * and playback transport live in the preview panel.
 */
export function TimelineToolbar(props: {
  timelineZoom: number;
  canSplit: boolean;
  canDelete: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSplit: () => void;
  onDelete: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
}) {
  return (
    <div className="timeline-toolbar flex min-h-11 flex-none items-center justify-between gap-2 border-t border-white/[0.05]">
      <div className="inline-flex items-center gap-0.5">
        <button className={toolbarButtonClassName} type="button" title="Undo timeline clip edit (Ctrl+Z)" onClick={props.onUndo}>
          <Undo2 size={16} />
        </button>
        <button className={toolbarButtonClassName} type="button" title="Redo timeline clip edit (Ctrl+Shift+Z)" onClick={props.onRedo}>
          <Redo2 size={16} />
        </button>
        <button
          className={toolbarButtonClassName}
          type="button"
          title="Split at playhead"
          disabled={!props.canSplit}
          onClick={props.onSplit}
        >
          <Scissors size={15} />
        </button>
        <button
          className={toolbarButtonClassName}
          type="button"
          title="Delete selected timeline items"
          disabled={!props.canDelete}
          onClick={props.onDelete}
        >
          <Trash2 size={15} />
        </button>
      </div>

      <div className="inline-flex items-center gap-0.5 text-neutral-300">
        <button
          className={toolbarButtonClassName}
          type="button"
          title="Zoom out timeline"
          onClick={props.onZoomOut}
          disabled={props.timelineZoom <= 1.0001}
        >
          <Minus size={14} />
        </button>
        <span className="min-w-[2.9rem] text-center text-[0.66rem] font-bold tabular-nums">
          {Math.round(props.timelineZoom * 100)}%
        </span>
        <button className={toolbarButtonClassName} type="button" title="Zoom in timeline" onClick={props.onZoomIn}>
          <Plus size={14} />
        </button>
        <button
          className={toolbarButtonClassName}
          type="button"
          title="Fit timeline"
          onClick={props.onZoomReset}
          disabled={props.timelineZoom <= 1.0001}
        >
          <Maximize2 size={13} />
        </button>
      </div>
    </div>
  );
}

/** The time ruler above the tracks, with major ticks spanning 0% through 100%. */
export function TimelineRuler(props: {
  duration: number;
  zoom?: number;
  markers?: TimelineMarker[];
  onMarkerClick?: (marker: TimelineMarker) => void;
}) {
  // Keep labels a similar distance apart at every zoom level: a fixed six
  // labels left a zoomed-in timeline with one timestamp on screen.
  const ticks = createTimelineTicks(props.duration, getRulerTickCount(props.zoom ?? 1));

  return (
    <div className="h-6 pl-[calc(var(--timeline-label-width)+var(--timeline-track-gap))] text-[0.62rem] font-medium tabular-nums text-neutral-500">
      <div className="relative h-full">
        <span className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-[repeating-linear-gradient(90deg,rgb(255_255_255_/_0.08)_0_1px,transparent_1px_2%)]" />
        {ticks.map((tick, index) => {
          const progress = ticks.length <= 1 ? 0 : index / (ticks.length - 1);
          const labelTransform = index === 0
            ? "translateX(0)"
            : index === ticks.length - 1
              ? "translateX(-100%)"
              : "translateX(-50%)";

          return (
            <span
              key={`${tick}-${index}`}
              data-timeline-ruler-tick
              className="absolute bottom-0 h-1.5 w-px bg-white/25"
              style={{ left: `${progress * 100}%` }}
            >
              <span
                className="absolute bottom-1.5 left-0 whitespace-nowrap pb-0.5"
                style={{ transform: labelTransform }}
              >
                {tick}
              </span>
            </span>
          );
        })}
        {props.duration > 0 ? (props.markers ?? []).map((marker) => (
          <button
            key={marker.id}
            className="group absolute bottom-0 top-0 z-10 w-3 -translate-x-1/2 cursor-pointer border-0 bg-transparent p-0"
            style={{ left: `${Math.min(100, (marker.time / props.duration) * 100)}%` }}
            type="button"
            title={`${marker.title || "Marker"}${marker.chapter ? " · chapter" : ""}`}
            aria-label={`Marker: ${marker.title || "Untitled"}`}
            data-timeline-marker
            // Clicking a flag jumps to it instead of starting a scrub.
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => props.onMarkerClick?.(marker)}
          >
            <span className={`absolute bottom-0 left-1/2 top-0.5 w-px ${marker.chapter ? "bg-white" : "bg-[#737373]"}`} />
            <span
              className={`absolute left-1/2 top-0.5 h-[7px] w-[9px] [clip-path:polygon(0_0,100%_0,70%_50%,100%_100%,0_100%)] ${
                marker.chapter ? "bg-white" : "bg-[#737373]"
              } group-hover:brightness-125`}
            />
          </button>
        )) : null}
      </div>
    </div>
  );
}

/** Labels across the full ruler width: six at 100%, proportionally more when zoomed. */
export function getRulerTickCount(zoom: number): number {
  return Math.max(6, Math.round(5 * Math.max(1, zoom)) + 1);
}

/**
 * The playhead: a thin white line topped with a dark rounded timecode pill,
 * CapCut style. The outer div is a widened invisible hit/positioning area
 * centered on the current time; the line is drawn with ::before.
 */
export function TimelinePlayhead(props: {
  playheadPercent: number;
  currentTime: number;
  color: string;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
}) {
  // Only the time badge grabs the playhead. The line itself lets presses
  // through: when the playhead rests on a clip edge (always true at 0:00), a
  // full-height grab strip covered that clip's trim handle, so dragging the
  // edge moved the playhead instead of trimming. The ruler still scrubs.
  return (
    <div
      className="pointer-events-none absolute bottom-1 top-0 z-[5] w-5 -translate-x-1/2 bg-transparent before:absolute before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-[var(--playhead-color)] before:content-['']"
      aria-hidden="true"
      data-timeline-playhead
      style={{
        "--playhead-color": props.color,
        left: `calc(var(--timeline-body-pad) + var(--timeline-label-width) + var(--timeline-track-gap) + (${props.playheadPercent} * (100% - (2 * var(--timeline-body-pad)) - var(--timeline-label-width) - var(--timeline-track-gap)) / 100))`
      } as React.CSSProperties}
    >
      <span
        className="pointer-events-auto absolute -top-0.5 left-1/2 -translate-x-1/2 cursor-ew-resize touch-none whitespace-nowrap rounded-md border border-white/50 bg-[#222226] px-2 py-0.5 text-[0.64rem] font-bold tabular-nums text-white"
        data-timeline-playhead-handle
        onPointerDown={(event) => { event.stopPropagation(); props.onPointerDown(event); }}
        onPointerMove={(event) => { event.stopPropagation(); props.onPointerMove(event); }}
        onPointerUp={(event) => { event.stopPropagation(); props.onPointerUp(event); }}
        onPointerCancel={(event) => { event.stopPropagation(); props.onPointerUp(event); }}
      >
        {formatSeconds(props.currentTime)}
      </span>
    </div>
  );
}

/** Right-click menu for the timeline: split at the clicked time or delete. */
export function TimelineContextMenuView(props: {
  x: number;
  y: number;
  canSplit: boolean;
  canDelete: boolean;
  onSplit: () => void;
  onDelete: () => void;
  /** Clean up for the clicked clip's sound; absent for clips with no sound. */
  audioCleanup?: ContextMenuAudioCleanup | null;
  /** Copy and paste a video clip's colour. */
  colorActions?: ContextMenuColorActions | null;
}) {
  const itemClassName =
    "flex min-h-8 w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded-md border-0 bg-transparent px-2 text-left text-[0.74rem] font-semibold text-neutral-100 hover:enabled:bg-white/10 disabled:cursor-not-allowed disabled:opacity-45";
  // Opened near an edge, the menu moves back inside the window.
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: props.x, top: props.y });
  useLayoutEffect(() => {
    const rect = menuRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition({
      left: Math.max(8, Math.min(props.x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(props.y, window.innerHeight - rect.height - 8))
    });
  }, [props.x, props.y, Boolean(props.colorActions), Boolean(props.audioCleanup)]);

  return (
    <div
      ref={menuRef}
      className="fixed z-40 min-w-32 rounded-lg border border-white/10 bg-[#1c1c1f] p-1"
      style={position}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button type="button" className={itemClassName} disabled={!props.canSplit} onClick={props.onSplit}>
        <Scissors size={14} />
        Split
      </button>
      {props.audioCleanup ? (
        <div className="group relative" data-clip-cleanup-menu>
          <button type="button" className={itemClassName} aria-haspopup="menu">
            <AudioLines size={14} />
            <span className="flex-1">Clean up audio</span>
            <ChevronRight size={13} className="text-neutral-400" />
          </button>
          <div
            className={`invisible absolute z-10 min-w-44 rounded-lg border border-white/10 bg-[#1c1c1f] p-1 opacity-0 transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100 ${
              // Near the bottom or right edge, open up or to the left so it stays on screen.
              position.top > window.innerHeight - 140 ? "bottom-[-5px]" : "top-[-5px]"
            } ${position.left > window.innerWidth - 400 ? "right-full mr-1" : "left-full ml-1"}`}
            role="menu"
          >
            <CleanupMenuItem label="Remove noise" on={props.audioCleanup.noise} onClick={() => props.audioCleanup?.onToggle("noise")} className={itemClassName} />
            <CleanupMenuItem label="Reduce echo" on={false} disabled className={itemClassName} />
            <CleanupMenuItem label="Even out loudness" on={props.audioCleanup.loudness} onClick={() => props.audioCleanup?.onToggle("loudness")} className={itemClassName} />
          </div>
        </div>
      ) : null}
      {props.colorActions ? (
        <>
          <div className="my-1 h-px bg-white/10" />
          <button type="button" className={itemClassName} data-color-action="copy" onClick={props.colorActions.onCopy}>
            <Copy size={14} />
            Copy look
          </button>
          <button type="button" className={itemClassName} data-color-action="paste" disabled={!props.colorActions.canPaste} onClick={props.colorActions.onPaste}>
            <ClipboardPaste size={14} />
            Paste look
          </button>
          <button type="button" className={itemClassName} data-color-action="paste-all" disabled={!props.colorActions.canPaste} onClick={props.colorActions.onPasteAll}>
            <ClipboardPaste size={14} />
            Paste look to all clips
          </button>
          <button type="button" className={itemClassName} data-color-action="reset" disabled={!props.colorActions.hasOwnColor} onClick={props.colorActions.onReset}>
            <RotateCcw size={14} />
            Reset colour
          </button>
          <div className="my-1 h-px bg-white/10" />
        </>
      ) : null}
      <button
        type="button"
        className={`${itemClassName} text-red-300`}
        disabled={!props.canDelete}
        onClick={props.onDelete}
      >
        <Trash2 size={14} />
        Delete
      </button>
    </div>
  );
}

export type ContextMenuAudioCleanup = {
  noise: boolean;
  loudness: boolean;
  onToggle: (kind: "noise" | "loudness") => void;
};

function CleanupMenuItem(props: { label: string; on: boolean; disabled?: boolean; className: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={props.on}
      className={props.className}
      disabled={props.disabled}
      title={props.disabled ? "Needs a speech model, coming later" : undefined}
      data-clip-cleanup={props.label}
      onClick={props.onClick}
    >
      <span className="grid size-[14px] place-items-center">{props.on ? <Check size={13} /> : null}</span>
      {props.label}
    </button>
  );
}

export type ContextMenuColorActions = {
  canPaste: boolean;
  hasOwnColor: boolean;
  onCopy: () => void;
  onPaste: () => void;
  onPasteAll: () => void;
  onReset: () => void;
};
