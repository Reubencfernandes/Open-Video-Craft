/**
 * The preview in a 9:16, 1:1 or 4:5 frame. The 16:9 composition (children)
 * either fits across the frame over a blurred copy of the screen, or fills
 * it, positioned by the crop (canvas.ts, which the export shares). The camera
 * is painted into a band or bubble of this frame from the composition's own
 * camera video, so playback stays in one place.
 */
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import {
  getCanvasAspect,
  getFramingOffset,
  getFramingOffsetAt,
  getFramingWindow,
  type CanvasLayout,
  type CanvasShape
} from "../../shared/editor-domain";

export function CanvasViewport(props: {
  shape: CanvasShape;
  layout: CanvasLayout;
  currentTime: number;
  zoom: number;
  mainVideoRef: RefObject<HTMLVideoElement | null>;
  cameraRef: RefObject<HTMLVideoElement | null>;
  showCamera: boolean;
  safeAreas: boolean;
  /** Dragging sideways frames the crop (Layout tool, crop or follow). */
  editable: boolean;
  /** x: the crop centre in percent of the picture; done when the drag ends. */
  onFrame: (x: number, done: boolean) => void;
  /** The 16:9 composition. */
  children: ReactNode;
  /** Drawn on the finished frame, like the export: subtitles, watermark, lower third. */
  overlay?: ReactNode;
}) {
  const aspect = getCanvasAspect(props.shape);
  const window = getFramingWindow(props.shape);
  const fit = props.layout.screen === "fit";
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; offset: number } | null>(null);
  const offset = dragOffset ?? getFramingOffsetAt(props.layout, props.shape, props.currentTime);

  const pictureStyle: CSSProperties = fit
    ? { left: 0, width: "100%", top: `${(100 - 56.25 * aspect) / 2}%`, height: `${56.25 * aspect}%` }
    : { top: 0, height: "100%", width: `${100 / window}%`, left: `${-(offset / window) * 100}%` };

  function beginDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (!props.editable || fit) return;
    event.preventDefault();
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, offset };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    const width = viewportRef.current?.getBoundingClientRect().width ?? 0;
    if (!drag || drag.pointerId !== event.pointerId || width <= 0) return;
    // Dragging the picture right shows more of its left side.
    const next = getFramingOffset((drag.offset - (event.clientX - drag.startX) / width * window + window / 2) * 100, window);
    setDragOffset(next);
    props.onFrame(round((next + window / 2) * 100), false);
  }

  function endDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    const final = dragOffset ?? drag.offset;
    setDragOffset(null);
    props.onFrame(round((final + window / 2) * 100), true);
  }

  return (
    <div
      className="relative flex-none overflow-hidden bg-[#030405] shadow-[0_18px_60px_rgb(0_0_0_/_0.58)] ring-1 ring-black/80"
      ref={viewportRef}
      data-canvas-viewport={props.shape}
      data-canvas-framing={props.layout.screen}
      style={{ aspectRatio: String(aspect), width: `calc(min(100cqw, ${aspect * 100}cqh) * ${props.zoom})`, containerType: "size" }}
    >
      {fit ? <VideoPaint videoRef={props.mainVideoRef} className="absolute inset-0 size-full scale-110 blur-xl brightness-[0.85]" cover /> : null}
      <div className="absolute" style={{ ...pictureStyle, containerType: "size" }} data-canvas-picture>
        {props.children}
      </div>
      {props.showCamera && props.layout.camera === "band" ? (
        <VideoPaint videoRef={props.cameraRef} className="absolute inset-x-0 top-0 z-[8] h-[30%] w-full" cover />
      ) : null}
      {props.showCamera && props.layout.camera === "bubble" && !fit ? (
        <VideoPaint
          videoRef={props.cameraRef}
          className="absolute bottom-[5%] right-[6%] z-[8] aspect-square w-[34%] rounded-full ring-2 ring-white/90"
          cover
        />
      ) : null}
      {props.overlay}
      {props.safeAreas ? <SafeAreas shape={props.shape} /> : null}
      {props.editable && !fit ? (
        <div
          className="absolute inset-0 z-[9] cursor-ew-resize touch-none"
          data-canvas-drag
          onPointerDown={beginDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        />
      ) : null}
    </div>
  );
}

/**
 * Paints a video element's current frame into a canvas, about 30 times a
 * second, cropped to cover the canvas. Used for the blurred fill and the
 * camera band or bubble.
 */
function VideoPaint(props: { videoRef: RefObject<HTMLVideoElement | null>; className: string; cover: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let frame = 0;
    let last = 0;
    const paint = (now: number) => {
      frame = requestAnimationFrame(paint);
      if (now - last < 33) return;
      last = now;
      const canvas = canvasRef.current;
      const video = props.videoRef.current;
      if (!canvas || !video || video.readyState < 2 || video.videoWidth === 0) return;
      const box = canvas.getBoundingClientRect();
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(2, Math.round(box.width * scale));
      const height = Math.max(2, Math.round(box.height * scale));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const context = canvas.getContext("2d");
      if (!context) return;
      const source = coverSource(video.videoWidth, video.videoHeight, width / height);
      context.drawImage(video, source.x, source.y, source.width, source.height, 0, 0, width, height);
    };
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, [props.videoRef]);
  return <canvas className={`pointer-events-none ${props.className}`} ref={canvasRef} aria-hidden="true" />;
}

/** The part of a picture that covers a box of the given aspect, centred. */
function coverSource(width: number, height: number, aspect: number) {
  if (width / height > aspect) {
    const cropped = height * aspect;
    return { x: (width - cropped) / 2, y: 0, width: cropped, height };
  }
  const cropped = width / aspect;
  return { x: 0, y: (height - cropped) / 2, width, height: cropped };
}

/** Where Shorts, Reels and feeds draw their own buttons and captions. */
function SafeAreas(props: { shape: CanvasShape }) {
  const tall = props.shape === "tall";
  const zone = "absolute border border-dashed border-white/55 bg-white/[0.06]";
  return (
    <div className="pointer-events-none absolute inset-0 z-[10]" data-safe-areas>
      {tall ? <span className={`${zone} inset-x-0 top-0 h-[8%]`} /> : null}
      {tall ? <span className={`${zone} bottom-[22%] right-0 top-[45%] w-[15%]`} /> : null}
      <span className={`${zone} inset-x-0 bottom-0 grid place-items-center ${tall ? "h-[22%]" : "h-[14%]"}`}>
        <span className="rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold text-white/85">Caption and app buttons sit here</span>
      </span>
    </div>
  );
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
