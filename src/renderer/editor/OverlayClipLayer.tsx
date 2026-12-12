/**
 * Clips on Video 2 and above in the preview: each in its box, highest track
 * in front, with its shape, border and entrance. Matches the export
 * (main/overlay-filters.ts): corner radius and border are measured against
 * the frame's height. In the Layout tool a clip can be dragged to move it.
 */
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  getEntranceProgress,
  getSlideStartX,
  type ClipPlacement
} from "../../shared/editor-domain";
import { cx } from "../classNames";

export type OverlayClip = {
  id: string;
  url: string;
  kind: "video" | "image";
  lane: number;
  start: number;
  end: number;
  sourceStart: number;
  placement: ClipPlacement;
};

export type OverlayClipLayerProps = {
  clips: OverlayClip[];
  selectedId: string | null;
  editable: boolean;
  onSelect: (id: string) => void;
  /** A drag in the preview; `done` on release. */
  onMove: (id: string, x: number, y: number, done: boolean) => void;
};

const roundedRadius = 0.03;
const borderWidth = 0.005;

export function OverlayClipLayer(props: OverlayClipLayerProps & { currentTime: number; playing: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [draft, setDraft] = useState<{ id: string; x: number; y: number } | null>(null);
  const dragRef = useRef<{ id: string; pointerId: number; startX: number; startY: number; x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => setFrame({ width: root.clientWidth, height: root.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  const active = props.clips
    .filter((clip) => props.currentTime >= clip.start && props.currentTime < clip.end)
    .sort((a, b) => a.lane - b.lane);

  function begin(event: ReactPointerEvent<HTMLDivElement>, clip: OverlayClip) {
    if (!props.editable || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    props.onSelect(clip.id);
    dragRef.current = { id: clip.id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: clip.placement.x, y: clip.placement.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function positionFor(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current!;
    const x = drag.x + (event.clientX - drag.startX) / Math.max(1, frame.width) * 100;
    const y = drag.y + (event.clientY - drag.startY) / Math.max(1, frame.height) * 100;
    return { x: Math.round(Math.min(150, Math.max(-50, x)) * 10) / 10, y: Math.round(Math.min(150, Math.max(-50, y)) * 10) / 10 };
  }

  function move(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = positionFor(event);
    setDraft({ id: drag.id, ...next });
  }

  function end(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = positionFor(event);
    dragRef.current = null;
    setDraft(null);
    if (Math.abs(next.x - drag.x) > 0.2 || Math.abs(next.y - drag.y) > 0.2) props.onMove(drag.id, next.x, next.y, true);
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-[6] overflow-hidden" ref={rootRef} data-overlay-clips>
      {active.map((clip) => {
        const placement = draft?.id === clip.id ? { ...clip.placement, x: draft.x, y: draft.y } : clip.placement;
        const progress = getEntranceProgress(placement, clip.start, props.currentTime);
        const eased = 1 - (1 - progress) ** 2;
        const transform = placement.entrance === "slide" && progress < 1
          ? `translateX(${(1 - eased) * (getSlideStartX(placement) - placement.x) / placement.width * 100}%)`
          : placement.entrance === "grow" && progress < 1
            ? `scale(${0.6 + 0.4 * eased})`
            : undefined;
        const selected = props.selectedId === clip.id;
        return (
          <div
            className={cx("absolute flex items-center justify-center", props.editable && "pointer-events-auto cursor-move")}
            style={{
              left: `${placement.x - placement.width / 2}%`,
              top: `${placement.y - placement.height / 2}%`,
              width: `${placement.width}%`,
              height: `${placement.height}%`,
              transform
            }}
            key={clip.id}
            data-overlay-clip={clip.id}
            onPointerDown={(event) => begin(event, clip)}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          >
            <OverlayMedia clip={clip} placement={placement} frame={frame} currentTime={props.currentTime} playing={props.playing} />
            {selected && props.editable ? <span className="pointer-events-none absolute -inset-1 rounded-[4px] border-2 border-dashed border-white/80" /> : null}
          </div>
        );
      })}
    </div>
  );
}

function OverlayMedia(props: { clip: OverlayClip; placement: ClipPlacement; frame: { width: number; height: number }; currentTime: number; playing: boolean }) {
  const { clip, placement, frame } = props;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [aspect, setAspect] = useState<number | null>(null);
  const sourceTime = clip.sourceStart + (props.currentTime - clip.start);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!props.playing || Math.abs(video.currentTime - sourceTime) > 0.3) video.currentTime = Math.max(0, sourceTime);
    if (props.playing && video.paused) void video.play().catch(() => undefined);
    if (!props.playing && !video.paused) video.pause();
  }, [sourceTime, props.playing]);

  const boxWidth = frame.width * placement.width / 100;
  const boxHeight = frame.height * placement.height / 100;
  const contained = placement.fit === "contain" && aspect
    ? aspect > boxWidth / Math.max(1, boxHeight) ? { width: boxWidth, height: boxWidth / aspect } : { width: boxHeight * aspect, height: boxHeight }
    : { width: boxWidth, height: boxHeight };
  const radius = placement.shape === "circle" ? "50%" : placement.shape === "rounded" ? `${Math.min(frame.height * roundedRadius, Math.min(contained.width, contained.height) / 2)}px` : 0;
  const style = {
    width: contained.width,
    height: contained.height,
    borderRadius: radius,
    boxShadow: placement.border ? `0 0 0 ${Math.max(2, frame.height * borderWidth)}px #ffffff` : undefined,
    objectFit: "cover" as const
  };
  return clip.kind === "image" ? (
    <img
      className="block max-w-none select-none"
      src={clip.url}
      alt=""
      draggable={false}
      style={style}
      onLoad={(event) => setAspect(event.currentTarget.naturalWidth / Math.max(1, event.currentTarget.naturalHeight))}
    />
  ) : (
    <video
      className="block max-w-none"
      ref={videoRef}
      src={clip.url}
      muted
      playsInline
      preload="auto"
      style={style}
      onLoadedMetadata={(event) => setAspect(event.currentTarget.videoWidth / Math.max(1, event.currentTarget.videoHeight))}
    />
  );
}
