/**
 * The Framing row for a 9:16, 1:1 or 4:5 crop: one diamond per framing point.
 * A click jumps to the point, a sideways drag moves it in time, and a
 * double-click removes it. Like the Hide row, range selection skips it.
 */
import { Crop } from "lucide-react";
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { cx } from "../classNames";
import type { FramingPoint } from "../../shared/editor-domain";
import { TimelineTrack } from "./TimelineTrack";

export type TimelineFramingLaneProps = {
  points: FramingPoint[];
  duration: number;
  onSeek: (time: number) => void;
  /** Called once a drag or a double-click is done, with every point. */
  onChange: (points: FramingPoint[]) => void;
};

export function TimelineFramingLane(props: TimelineFramingLaneProps & { renderDuration: number }) {
  const laneRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ index: number; pointerId: number; startX: number; time: number; moved: boolean } | null>(null);
  const [dragTime, setDragTime] = useState<{ index: number; time: number } | null>(null);

  function timeFor(drag: { startX: number; time: number }, clientX: number): number {
    const width = laneRef.current?.getBoundingClientRect().width ?? 0;
    if (width <= 0 || props.renderDuration <= 0) return drag.time;
    const time = drag.time + (clientX - drag.startX) / width * props.renderDuration;
    return Math.round(Math.min(props.duration, Math.max(0, time)) * 100) / 100;
  }

  function begin(event: ReactPointerEvent<HTMLButtonElement>, index: number) {
    event.preventDefault();
    event.stopPropagation();
    dragRef.current = { index, pointerId: event.pointerId, startX: event.clientX, time: props.points[index].time, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (Math.abs(event.clientX - drag.startX) > 3) drag.moved = true;
    if (drag.moved) setDragTime({ index: drag.index, time: timeFor(drag, event.clientX) });
  }

  function end(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragTime(null);
    if (!drag.moved) {
      props.onSeek(props.points[drag.index].time);
      return;
    }
    const time = timeFor(drag, event.clientX);
    props.onChange(props.points.map((point, index) => (index === drag.index ? { ...point, time } : point)));
  }

  return (
    <TimelineTrack laneId="framing" label="Framing" icon={<Crop size={14} />}>
      <div className="absolute inset-0" ref={laneRef} data-framing-lane>
        {props.points.map((point, index) => {
          const time = dragTime?.index === index ? dragTime.time : point.time;
          return (
            <button
              className={cx(
                "absolute top-1/2 z-[1] size-3 -translate-x-1/2 -translate-y-1/2 rotate-45 cursor-ew-resize touch-none rounded-[2px] border border-black/50 bg-[#f5f5f5] hover:bg-white",
                dragTime?.index === index && "ring-2 ring-white/60"
              )}
              style={{ left: `${props.renderDuration > 0 ? time / props.renderDuration * 100 : 0}%` }}
              type="button"
              key={`${point.time}-${index}`}
              data-framing-point={point.time}
              aria-label={`Framing point at ${point.time.toFixed(1)} s, ${Math.round(point.x)}% across. Double-click to remove.`}
              title="Drag to move · double-click to remove"
              onPointerDown={(event) => begin(event, index)}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
              onDoubleClick={() => props.onChange(props.points.filter((_, other) => other !== index))}
            />
          );
        })}
      </div>
    </TimelineTrack>
  );
}
