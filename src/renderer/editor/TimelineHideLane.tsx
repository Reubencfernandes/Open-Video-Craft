/**
 * The Hide row: one bar per hidden area. A click selects it and opens the Hide
 * tool; dragging the bar moves it, dragging an edge changes when it starts or
 * ends. It isn't a marquee lane, so range selection skips it.
 */
import { EyeOff } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "../classNames";
import { TimelineTrack } from "./TimelineTrack";
import { createTimelineClipStyle } from "./timeline-utils";
import type { Redaction } from "./types";
import { useRangeClipDrag } from "./useRangeClipDrag";
import type { TimeRange } from "./useRangeClipDrag";

export { shiftRange } from "./useRangeClipDrag";

export type TimelineHideLaneProps = {
  redactions: Redaction[];
  duration: number;
  selectedId: string | null;
  onSelect: (redaction: Redaction) => void;
  /** `done` is true when the drag ends. */
  onChange: (id: string, patch: TimeRange, done: boolean) => void;
};

export function TimelineHideLane(props: TimelineHideLaneProps & { renderDuration: number }) {
  const drag = useRangeClipDrag<Redaction>({
    renderDuration: props.renderDuration,
    duration: props.duration,
    onSelect: props.onSelect,
    onChange: props.onChange
  });

  return (
    <TimelineTrack laneId="hide" label="Hide" icon={<EyeOff size={14} />}>
      {props.redactions.map((redaction) => (
        <RangeClip
          key={redaction.id}
          dataName="data-hide-clip"
          id={redaction.id}
          label={redaction.label || "Hidden area"}
          icon={<EyeOff className="relative z-[2] flex-none" size={13} />}
          className={cx(
            "bg-[#52525b] bg-[repeating-linear-gradient(135deg,rgba(255,255,255,0.07)_0_6px,transparent_6px_12px)]",
            redaction.enabled === false && "opacity-45"
          )}
          start={redaction.start}
          end={redaction.end}
          renderDuration={props.renderDuration}
          selected={redaction.id === props.selectedId}
          onKeyboardSelect={() => props.onSelect(redaction)}
          dragProps={(mode) => drag(redaction, mode)}
        />
      ))}
    </TimelineTrack>
  );
}

/** A timeline bar with grab-able edges, for lanes that use useRangeClipDrag. */
export function RangeClip(props: {
  dataName: string;
  id: string;
  label: string;
  icon: ReactNode;
  className?: string;
  start: number;
  end: number;
  renderDuration: number;
  selected: boolean;
  onKeyboardSelect: () => void;
  /** Row within the lane when bars overlap: [row, rows]. */
  row?: [number, number];
  dragProps: (mode: "move" | "start" | "end") => ReturnType<ReturnType<typeof useRangeClipDrag>>;
}) {
  return (
    <button
      className={cx(
        "group absolute top-[0.15rem] z-[1] inline-flex h-[2.2rem] min-w-0 cursor-move touch-none items-center gap-1.5 overflow-hidden rounded-md border px-2 text-left text-[0.68rem] font-semibold text-white hover:brightness-110",
        props.className,
        props.selected ? "border-white" : "border-black/40"
      )}
      type="button"
      {...{ [props.dataName]: props.id }}
      title={props.label}
      style={{
        ...createTimelineClipStyle(props.start, props.end - props.start, props.renderDuration),
        ...(props.row && props.row[1] > 1 ? {
          top: `calc(0.15rem + ${props.row[0]} * (2.2rem + 2px) / ${props.row[1]})`,
          height: `calc((2.2rem - ${props.row[1] - 1} * 2px) / ${props.row[1]})`
        } : {})
      }}
      onClick={(event) => {
        if (event.detail === 0) props.onKeyboardSelect();
      }}
      {...props.dragProps("move")}
    >
      {props.icon}
      <strong className="relative z-[2] min-w-0 truncate">{props.label}</strong>
      {(["start", "end"] as const).map((edge) => (
        <span
          className={cx(
            "absolute inset-y-0 z-[3] w-2 cursor-ew-resize opacity-0 transition-opacity group-hover:opacity-100",
            edge === "start" ? "left-0 rounded-l-md bg-white/30" : "right-0 rounded-r-md bg-white/30"
          )}
          aria-hidden="true"
          key={edge}
          {...props.dragProps(edge)}
        />
      ))}
    </button>
  );
}
