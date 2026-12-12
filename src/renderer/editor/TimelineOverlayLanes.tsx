/**
 * Video 2 and above, drawn over Video 1 (the highest track in front, so it is
 * listed first). Clips move and trim like the Hide row's bars; each track can
 * be hidden or locked. While media is dragged over the timeline, a row on top
 * takes a drop to start a new track.
 *
 * These rows sit outside the marquee's lanes: range selection and its edits
 * only cover Video 1, audio and the effect rows.
 */
import { Eye, EyeOff, Film, ImageIcon, Lock, LockOpen } from "lucide-react";
import { useState } from "react";
import { cx } from "../classNames";
import { RangeClip } from "./TimelineHideLane";
import { TimelineTrack } from "./TimelineTrack";
import { useRangeClipDrag } from "./useRangeClipDrag";

export type TimelineOverlayClip = { id: string; label: string; kind: "video" | "image"; start: number; end: number };

export type TimelineOverlayLanesProps = {
  /** Highest track first. */
  lanes: Array<{ lane: number; hidden: boolean; locked: boolean; clips: TimelineOverlayClip[] }>;
  duration: number;
  selectedId: string | null;
  /** Media is being dragged over the timeline. */
  dropActive: boolean;
  onSelect: (id: string) => void;
  /** A move or trim; `done` once the pointer is released. */
  onChange: (id: string, range: { start: number; end: number }, done: boolean) => void;
  onToggleHidden: (lane: number) => void;
  onToggleLocked: (lane: number) => void;
};

export function TimelineOverlayLanes(props: TimelineOverlayLanesProps & { renderDuration: number }) {
  const [drafts, setDrafts] = useState<Record<string, { start: number; end: number }>>({});
  const nextTrack = (props.lanes.length > 0 ? Math.max(...props.lanes.map((item) => item.lane)) + 1 : 0) + 2;
  const drag = useRangeClipDrag<TimelineOverlayClip>({
    renderDuration: props.renderDuration,
    duration: props.duration,
    onSelect: (clip) => props.onSelect(clip.id),
    onChange: (id, range, done) => {
      setDrafts((current) => {
        const next = { ...current };
        if (done) delete next[id];
        else next[id] = range;
        return next;
      });
      if (done) props.onChange(id, range, true);
    }
  });

  if (props.lanes.length === 0 && !props.dropActive) return null;
  return (
    <div className="grid content-start gap-1" data-overlay-lanes>
      {props.dropActive ? (
        <div
          className="grid h-8 place-items-center rounded-md border border-dashed border-white/30 bg-white/[0.04] text-[0.7rem] font-semibold text-neutral-300"
          data-overlay-drop="new"
        >
          Drop here to add Video {nextTrack}
        </div>
      ) : null}
      {props.lanes.map((track) => (
        <div className="contents" data-overlay-drop={track.lane} key={track.lane}>
          <TimelineTrack
            laneId={`overlay:${track.lane}`}
            label={`Video ${track.lane + 2}`}
            icon={<Film size={14} />}
            labelControl={
              <span className="inline-flex flex-none items-center gap-0.5">
                <button
                  className="grid size-5 place-items-center rounded text-neutral-400 hover:bg-white/10 hover:text-white"
                  type="button"
                  aria-pressed={track.hidden}
                  aria-label={track.hidden ? `Show Video ${track.lane + 2}` : `Hide Video ${track.lane + 2}`}
                  data-overlay-hide={track.lane}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => props.onToggleHidden(track.lane)}
                >
                  {track.hidden ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
                <button
                  className="grid size-5 place-items-center rounded text-neutral-400 hover:bg-white/10 hover:text-white"
                  type="button"
                  aria-pressed={track.locked}
                  aria-label={track.locked ? `Unlock Video ${track.lane + 2}` : `Lock Video ${track.lane + 2}`}
                  data-overlay-lock={track.lane}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => props.onToggleLocked(track.lane)}
                >
                  {track.locked ? <Lock size={12} /> : <LockOpen size={12} />}
                </button>
              </span>
            }
          >
            {track.clips.map((clip) => {
              const range = drafts[clip.id] ?? clip;
              return (
                <RangeClip
                  key={clip.id}
                  dataName="data-overlay-timeline-clip"
                  id={clip.id}
                  label={clip.label}
                  icon={clip.kind === "image" ? <ImageIcon className="relative z-[2] flex-none" size={13} /> : <Film className="relative z-[2] flex-none" size={13} />}
                  className={cx("bg-[#0e7490]", track.hidden && "opacity-40", track.locked && "cursor-not-allowed")}
                  start={range.start}
                  end={range.end}
                  renderDuration={props.renderDuration}
                  selected={clip.id === props.selectedId}
                  onKeyboardSelect={() => props.onSelect(clip.id)}
                  dragProps={(mode) => track.locked
                    ? {
                      onPointerDown: (event) => {
                        event.stopPropagation();
                        props.onSelect(clip.id);
                      },
                      onPointerMove: () => undefined,
                      onPointerUp: () => undefined,
                      onPointerCancel: () => undefined
                    }
                    : drag(clip, mode)}
                />
              );
            })}
          </TimelineTrack>
        </div>
      ))}
    </div>
  );
}
