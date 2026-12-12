/**
 * Hidden areas drawn over the screen video: blur through backdrop-filter,
 * pixelation from a tiny canvas copy of the video, or a solid block. With the
 * Hide tool open, the selected area can be dragged and resized.
 */
import { useEffect, useRef } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, RefObject } from "react";
import { getRedactionBoxAt } from "../../shared/editor-domain";
import type { Redaction } from "./types";

type DragMode = "move" | "nw" | "ne" | "sw" | "se";

const handles: Array<{ mode: Exclude<DragMode, "move">; className: string }> = [
  { mode: "nw", className: "-left-1.5 -top-1.5 cursor-nwse-resize" },
  { mode: "ne", className: "-right-1.5 -top-1.5 cursor-nesw-resize" },
  { mode: "sw", className: "-bottom-1.5 -left-1.5 cursor-nesw-resize" },
  { mode: "se", className: "-bottom-1.5 -right-1.5 cursor-nwse-resize" }
];

export function RedactionLayer(props: {
  redactions: Redaction[];
  currentTime: number;
  screenStyle: CSSProperties;
  videoRef: RefObject<HTMLVideoElement | null>;
  editable: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** `done` is true when a drag ends. */
  onChange: (id: string, patch: Pick<Redaction, "x" | "y" | "width" | "height">, done: boolean) => void;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    id: string;
    mode: DragMode;
    pointerId: number;
    startX: number;
    startY: number;
    box: Pick<Redaction, "x" | "y" | "width" | "height">;
    last: Pick<Redaction, "x" | "y" | "width" | "height">;
  } | null>(null);

  const visible = props.redactions.filter((redaction) =>
    (redaction.enabled !== false && props.currentTime >= redaction.start && props.currentTime <= redaction.end) ||
    (props.editable && redaction.id === props.selectedId)
  );
  if (visible.length === 0) return null;

  function beginDrag(event: ReactPointerEvent<HTMLElement>, redaction: Redaction, mode: DragMode) {
    if (!props.editable) return;
    event.preventDefault();
    event.stopPropagation();
    props.onSelect(redaction.id);
    const box = { x: redaction.x, y: redaction.y, width: redaction.width, height: redaction.height };
    dragRef.current = { id: redaction.id, mode, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, box, last: box };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: ReactPointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    const bounds = layerRef.current?.getBoundingClientRect();
    if (!drag || drag.pointerId !== event.pointerId || !bounds || bounds.width <= 0) return;
    const dx = (event.clientX - drag.startX) / bounds.width * 100;
    const dy = (event.clientY - drag.startY) / bounds.height * 100;
    drag.last = resizeBox(drag.box, drag.mode, dx, dy);
    props.onChange(drag.id, drag.last, false);
  }

  function endDrag(event: ReactPointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    dragRef.current = null;
    props.onChange(drag.id, drag.last, true);
  }

  return (
    <div
      className="pointer-events-none absolute z-[5]"
      ref={layerRef}
      data-redaction-layer
      style={{ ...props.screenStyle, clipPath: undefined, overflow: "visible", background: "transparent", boxShadow: "none" }}
    >
      {visible.map((redaction) => {
        const box = getRedactionBoxAt(redaction, props.currentTime);
        const active = redaction.enabled !== false && props.currentTime >= redaction.start && props.currentTime <= redaction.end;
        const selected = props.editable && redaction.id === props.selectedId;
        return (
          <div
            className={`absolute ${props.editable ? "pointer-events-auto cursor-move touch-none" : ""} ${selected ? "outline outline-2 outline-sky-300/90" : ""}`}
            data-redaction-id={redaction.id}
            data-redaction-style={redaction.style}
            key={redaction.id}
            style={{
              left: `${box.x}%`,
              top: `${box.y}%`,
              width: `${redaction.width}%`,
              height: `${redaction.height}%`,
              ...(active ? getEffectStyle(redaction) : { outlineStyle: "dashed" })
            }}
            onPointerDown={(event) => beginDrag(event, redaction, "move")}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            {active && redaction.style === "pixelate" ? <PixelatedBox redaction={redaction} box={box} videoRef={props.videoRef} /> : null}
            {selected ? handles.map((handle) => (
              <span
                className={`absolute size-3 rounded-full border-2 border-sky-300 bg-white ${handle.className}`}
                key={handle.mode}
                onPointerDown={(event) => beginDrag(event, redaction, handle.mode)}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              />
            )) : null}
          </div>
        );
      })}
    </div>
  );
}

function getEffectStyle(redaction: Redaction): CSSProperties {
  if (redaction.style === "solid") return { background: "#000000" };
  if (redaction.style === "pixelate") return { overflow: "hidden" };
  // Matches the export's blur: sigma (2 + 0.38 × strength) px at 1080 p.
  const blur = `blur(${((2 + redaction.strength * 0.38) / 10.8).toFixed(2)}cqh)`;
  return { backdropFilter: blur, WebkitBackdropFilter: blur };
}

export function resizeBox(
  box: Pick<Redaction, "x" | "y" | "width" | "height">,
  mode: DragMode,
  dx: number,
  dy: number
): Pick<Redaction, "x" | "y" | "width" | "height"> {
  const minimum = 1;
  let { x, y, width, height } = box;
  if (mode === "move") {
    x = Math.min(100 - width, Math.max(0, x + dx));
    y = Math.min(100 - height, Math.max(0, y + dy));
  } else {
    if (mode === "nw" || mode === "sw") {
      const left = Math.min(x + width - minimum, Math.max(0, x + dx));
      width = x + width - left;
      x = left;
    } else {
      width = Math.min(100 - x, Math.max(minimum, width + dx));
    }
    if (mode === "nw" || mode === "ne") {
      const top = Math.min(y + height - minimum, Math.max(0, y + dy));
      height = y + height - top;
      y = top;
    } else {
      height = Math.min(100 - y, Math.max(minimum, height + dy));
    }
  }
  const round = (value: number) => Math.round(value * 100) / 100;
  return { x: round(x), y: round(y), width: round(width), height: round(height) };
}

/** Draws the area's part of the video into a canvas a few pixels across, shown blocky. */
function PixelatedBox(props: { redaction: Redaction; box: { x: number; y: number }; videoRef: RefObject<HTMLVideoElement | null> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef(props.box);
  boxRef.current = props.box;
  const { width, height, strength } = props.redaction;

  useEffect(() => {
    let frame = 0;
    const draw = () => {
      const video = props.videoRef.current;
      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d");
      if (video && canvas && context && video.videoWidth > 0) {
        // Same pixel size as the export: (4 + 0.36 × strength) px at 1080 p.
        const block = (4 + strength * 0.36) / 1080 * 100;
        const rows = Math.max(1, Math.round(height / block));
        const sourceWidth = width / 100 * video.videoWidth;
        const sourceHeight = height / 100 * video.videoHeight;
        const columns = Math.max(1, Math.round(rows * sourceWidth / Math.max(1, sourceHeight)));
        if (canvas.width !== columns) canvas.width = columns;
        if (canvas.height !== rows) canvas.height = rows;
        try {
          context.drawImage(video, boxRef.current.x / 100 * video.videoWidth, boxRef.current.y / 100 * video.videoHeight, sourceWidth, sourceHeight, 0, 0, columns, rows);
        } catch {
          // A frame that isn't decoded yet; the next tick draws it.
        }
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [props.videoRef, width, height, strength]);

  return <canvas className="block size-full [image-rendering:pixelated]" ref={canvasRef} />;
}
