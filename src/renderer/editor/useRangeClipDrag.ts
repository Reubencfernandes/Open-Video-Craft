/**
 * Move and trim for timeline bars that keep their own state (hidden areas,
 * shapes): a press without movement selects, dragging the bar moves it and
 * dragging an edge changes its start or end.
 */
import { useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { timelineDragThresholdPx } from "./timeline-selection";

export type RangeDragMode = "move" | "start" | "end";
export type TimeRange = { start: number; end: number };

export function useRangeClipDrag<T extends TimeRange & { id: string }>(options: {
  renderDuration: number;
  duration: number;
  onSelect: (item: T) => void;
  onChange: (id: string, range: TimeRange, done: boolean) => void;
}) {
  const dragRef = useRef<{
    item: T;
    mode: RangeDragMode;
    pointerId: number;
    startX: number;
    secondsPerPixel: number;
    moved: boolean;
    last: TimeRange;
  } | null>(null);

  function begin(event: ReactPointerEvent<HTMLElement>, item: T, mode: RangeDragMode) {
    if (event.button !== 0) return;
    event.stopPropagation();
    const lane = event.currentTarget.closest<HTMLElement>(".track-lane");
    const width = lane?.getBoundingClientRect().width ?? 0;
    if (width <= 0) return;
    dragRef.current = {
      item,
      mode,
      pointerId: event.pointerId,
      startX: event.clientX,
      secondsPerPixel: options.renderDuration / width,
      moved: false,
      last: { start: item.start, end: item.end }
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: ReactPointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const pixels = event.clientX - drag.startX;
    if (!drag.moved && Math.abs(pixels) < timelineDragThresholdPx) return;
    drag.moved = true;
    drag.last = shiftRange(drag.item, drag.mode, pixels * drag.secondsPerPixel, options.duration);
    options.onChange(drag.item.id, drag.last, false);
  }

  function end(event: ReactPointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (drag.moved) options.onChange(drag.item.id, drag.last, true);
    else options.onSelect(drag.item);
  }

  /** Props for the bar (mode "move") or one of its edges. */
  return (item: T, mode: RangeDragMode) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => begin(event, item, mode),
    onPointerMove: move,
    onPointerUp: end,
    onPointerCancel: end
  });
}

export function shiftRange(range: TimeRange, mode: RangeDragMode, seconds: number, duration: number): TimeRange {
  const minimum = 0.1;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  if (mode === "move") {
    const length = range.end - range.start;
    const start = Math.min(Math.max(0, duration - length), Math.max(0, range.start + seconds));
    return { start: round(start), end: round(start + length) };
  }
  if (mode === "start") {
    return { start: round(Math.min(range.end - minimum, Math.max(0, range.start + seconds))), end: range.end };
  }
  return { start: range.start, end: round(Math.max(range.start + minimum, Math.min(duration, range.end + seconds))) };
}
