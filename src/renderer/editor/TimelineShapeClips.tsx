/** Shape bars on the Text & shapes lane, drawn after the text clips. */
import { Circle, Focus, Highlighter, MessageSquare, MoveUpRight, Square } from "lucide-react";
import type { ReactNode } from "react";
import { getStepNumbers, shapeDefaults } from "../../shared/editor-domain";
import { RangeClip } from "./TimelineHideLane";
import type { ShapeKind, ShapeOverlay } from "./types";
import { useRangeClipDrag } from "./useRangeClipDrag";
import type { TimeRange } from "./useRangeClipDrag";

const icons: Record<ShapeKind, ReactNode> = {
  arrow: <MoveUpRight className="relative z-[2] flex-none" size={13} />,
  box: <Square className="relative z-[2] flex-none" size={13} />,
  highlight: <Highlighter className="relative z-[2] flex-none" size={13} />,
  step: <Circle className="relative z-[2] flex-none" size={13} />,
  callout: <MessageSquare className="relative z-[2] flex-none" size={13} />,
  spotlight: <Focus className="relative z-[2] flex-none" size={13} />
};

export type TimelineShapeClipsProps = {
  shapes: ShapeOverlay[];
  duration: number;
  selectedId: string | null;
  onSelect: (shape: ShapeOverlay) => void;
  /** `done` is true when the drag ends. */
  onChange: (id: string, range: TimeRange, done: boolean) => void;
};

export function TimelineShapeClips(props: TimelineShapeClipsProps & { renderDuration: number }) {
  const drag = useRangeClipDrag<ShapeOverlay>({
    renderDuration: props.renderDuration,
    duration: props.duration,
    onSelect: props.onSelect,
    onChange: props.onChange
  });
  const steps = getStepNumbers(props.shapes);
  const rows = packRows(props.shapes);
  return (
    <>
      {props.shapes.map((shape) => {
        const label = shape.kind === "step" ? `Step ${steps.get(shape.id) ?? 1}`
          : shape.kind === "callout" && shape.text?.trim() ? shape.text.trim()
            : shapeDefaults[shape.kind].label;
        return (
          <RangeClip
            key={shape.id}
            dataName="data-shape-clip"
            id={shape.id}
            label={label}
            icon={icons[shape.kind]}
            className="bg-[#155e75]"
            start={shape.start}
            end={shape.end}
            renderDuration={props.renderDuration}
            selected={shape.id === props.selectedId}
            row={rows.get(shape.id)}
            onKeyboardSelect={() => props.onSelect(shape)}
            dragProps={(mode) => drag(shape, mode)}
          />
        );
      })}
    </>
  );
}

/** Overlapping shapes split the lane into rows (at most four) so each stays grab-able. */
export function packRows(items: Array<{ id: string; start: number; end: number }>): Map<string, [number, number]> {
  const ordered = [...items].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const rowEnds: number[] = [];
  const rowOf = new Map<string, number>();
  for (const item of ordered) {
    let row = rowEnds.findIndex((end) => end <= item.start + 1e-6);
    if (row < 0) row = rowEnds.length < 4 ? rowEnds.length : rowEnds.indexOf(Math.min(...rowEnds));
    rowEnds[row] = Math.max(rowEnds[row] ?? 0, item.end);
    rowOf.set(item.id, row);
  }
  const rows = Math.max(1, rowEnds.length);
  return new Map([...rowOf].map(([id, row]) => [id, [row, rows]]));
}
