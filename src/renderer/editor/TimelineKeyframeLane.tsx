/**
 * One row of keyframe diamonds for an animated layer (the camera or a text
 * overlay). A click jumps to the keyframe, a sideways drag retimes it, and
 * right-click picks its easing or deletes it.
 */
import { Diamond } from "lucide-react";
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { cx } from "../classNames";
import type { KeyframeEasing, KeyframeTarget } from "../../shared/editor-domain";
import { TimelineTrack } from "./TimelineTrack";

export type TimelineKeyframeLaneProps = {
  target: KeyframeTarget;
  label: string;
  points: Array<{ time: number; easing: KeyframeEasing }>;
  duration: number;
  onSeek: (time: number) => void;
  onRetime: (from: number, to: number) => void;
  onEasing: (time: number, easing: KeyframeEasing) => void;
  onRemove: (time: number) => void;
};

const menuEasings: Array<{ id: KeyframeEasing; label: string }> = [
  { id: "smooth", label: "Smooth" },
  { id: "linear", label: "Linear" },
  { id: "overshoot", label: "Overshoot" },
  { id: "hold", label: "Hold" }
];

export function TimelineKeyframeLane(props: TimelineKeyframeLaneProps & { renderDuration: number }) {
  const laneRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ time: number; pointerId: number; startX: number; moved: boolean } | null>(null);
  const [dragTime, setDragTime] = useState<{ from: number; to: number } | null>(null);
  const [menu, setMenu] = useState<{ time: number; left: number } | null>(null);

  function timeFor(drag: { startX: number; time: number }, clientX: number): number {
    const width = laneRef.current?.getBoundingClientRect().width ?? 0;
    if (width <= 0 || props.renderDuration <= 0) return drag.time;
    const time = drag.time + (clientX - drag.startX) / width * props.renderDuration;
    return Math.round(Math.min(props.duration, Math.max(0, time)) * 100) / 100;
  }

  function begin(event: ReactPointerEvent<HTMLButtonElement>, time: number) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    setMenu(null);
    dragRef.current = { time, pointerId: event.pointerId, startX: event.clientX, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (Math.abs(event.clientX - drag.startX) > 3) drag.moved = true;
    if (drag.moved) setDragTime({ from: drag.time, to: timeFor(drag, event.clientX) });
  }

  function end(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragTime(null);
    if (!drag.moved) props.onSeek(drag.time);
    else props.onRetime(drag.time, timeFor(drag, event.clientX));
  }

  const leftOf = (time: number) => (props.renderDuration > 0 ? time / props.renderDuration * 100 : 0);

  return (
    <TimelineTrack laneId={`keyframes:${props.target}`} label={props.label} icon={<Diamond size={14} />}>
      <div className="absolute inset-0" ref={laneRef} data-keyframe-lane={props.target}>
        {props.points.map((point) => {
          const time = dragTime?.from === point.time ? dragTime.to : point.time;
          return (
            <button
              className={cx(
                "absolute top-1/2 z-[1] size-3 -translate-x-1/2 -translate-y-1/2 rotate-45 cursor-ew-resize touch-none border border-black/50 hover:brightness-125",
                point.easing === "hold" ? "rounded-none bg-[#9ca3af]" : point.easing === "linear" ? "rounded-none bg-[#fbbf24]" : "rounded-[2px] bg-[#f5f5f5]",
                (dragTime?.from === point.time || menu?.time === point.time) && "ring-2 ring-white/60"
              )}
              style={{ left: `${leftOf(time)}%` }}
              type="button"
              key={point.time}
              data-keyframe-time={point.time}
              aria-label={`Keyframe at ${point.time.toFixed(2)} s, ${point.easing}. Right-click for easing.`}
              title={`${point.easing} · drag to move · right-click for more`}
              onPointerDown={(event) => begin(event, point.time)}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setMenu({ time: point.time, left: leftOf(point.time) });
              }}
            />
          );
        })}
        {menu ? (
          <>
            <div className="fixed inset-0 z-[40]" onPointerDown={() => setMenu(null)} onContextMenu={(event) => { event.preventDefault(); setMenu(null); }} />
            <div
              className="absolute top-full z-[41] mt-1 grid min-w-[150px] -translate-x-1/2 gap-0.5 rounded-lg border border-white/10 bg-[#1b1d22] p-1 shadow-xl"
              style={{ left: `${menu.left}%` }}
              role="menu"
              data-keyframe-menu
            >
              {menuEasings.map((easing) => {
                const current = props.points.find((point) => point.time === menu.time)?.easing === easing.id;
                return (
                  <button
                    className={cx("rounded-md px-2.5 py-1.5 text-left text-xs font-semibold hover:bg-white/10", current ? "text-white" : "text-neutral-300")}
                    type="button"
                    role="menuitemradio"
                    aria-checked={current}
                    key={easing.id}
                    onClick={() => {
                      props.onEasing(menu.time, easing.id);
                      setMenu(null);
                    }}
                  >
                    {easing.label}
                  </button>
                );
              })}
              <div className="my-0.5 h-px bg-white/10" />
              <button
                className="rounded-md px-2.5 py-1.5 text-left text-xs font-semibold text-[#ff8a8a] hover:bg-white/10"
                type="button"
                role="menuitem"
                onClick={() => {
                  props.onRemove(menu.time);
                  setMenu(null);
                }}
              >
                Delete keyframe
              </button>
            </div>
          </>
        ) : null}
      </div>
    </TimelineTrack>
  );
}
