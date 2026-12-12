/**
 * Arrows, boxes, highlights, steps, callouts and spotlights over the preview,
 * drawn as SVG in real pixels from the same geometry and entrance timing the
 * export rasterises (shared/editor-domain/shapes.ts). With the Text & shapes
 * tool open, shapes can be picked, moved and resized.
 */
import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  getArrowGeometry,
  getContrastTextColor,
  getShapeEntrance,
  getShapeProgress,
  getShapeRadius,
  getShapeTextSize,
  getStepNumbers,
  highlightOpacity,
  spotlightDim
} from "../../shared/editor-domain";
import type { ShapeOverlay } from "./types";
import { resizeBox } from "./RedactionLayer";

type Box = Pick<ShapeOverlay, "x" | "y" | "width" | "height">;
type DragMode = "move" | "nw" | "ne" | "sw" | "se" | "tail" | "head";

export function ShapeOverlayLayer(props: {
  shapes: ShapeOverlay[];
  currentTime: number;
  editable: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onChange: (id: string, box: Box, done: boolean) => void;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const dragRef = useRef<{ id: string; mode: DragMode; pointerId: number; startX: number; startY: number; box: Box; last: Box } | null>(null);

  useEffect(() => {
    const element = layerRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    setSize({ width: element.clientWidth, height: element.clientHeight });
    return () => observer.disconnect();
  }, []);

  const steps = getStepNumbers(props.shapes);
  const visible = props.shapes.filter((shape) =>
    (props.currentTime >= shape.start && props.currentTime <= shape.end) || (props.editable && shape.id === props.selectedId));
  // Spotlights first, so they dim the picture but not the other shapes.
  const ordered = [...visible].sort((a, b) => Number(b.kind === "spotlight") - Number(a.kind === "spotlight") || a.start - b.start);
  const scale = size.height / 1080;

  function beginDrag(event: ReactPointerEvent<Element>, shape: ShapeOverlay, mode: DragMode) {
    if (!props.editable) return;
    event.preventDefault();
    event.stopPropagation();
    props.onSelect(shape.id);
    const box = { x: shape.x, y: shape.y, width: shape.width, height: shape.height };
    dragRef.current = { id: shape.id, mode, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, box, last: box };
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
  }

  function moveDrag(event: ReactPointerEvent<Element>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || size.width <= 0) return;
    const dx = (event.clientX - drag.startX) / size.width * 100;
    const dy = (event.clientY - drag.startY) / size.height * 100;
    drag.last = dragShape(drag.box, drag.mode, dx, dy);
    props.onChange(drag.id, drag.last, false);
  }

  function endDrag(event: ReactPointerEvent<Element>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    const target = event.currentTarget as Element;
    if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
    props.onChange(drag.id, drag.last, true);
  }

  const handlers = (shape: ShapeOverlay, mode: DragMode) => ({
    onPointerDown: (event: ReactPointerEvent<Element>) => beginDrag(event, shape, mode),
    onPointerMove: moveDrag,
    onPointerUp: endDrag,
    onPointerCancel: endDrag
  });

  return (
    <div className="pointer-events-none absolute inset-0 z-[6] overflow-hidden" ref={layerRef} data-shape-layer>
      {size.width > 0 && ordered.length > 0 ? (
        <svg className="absolute inset-0 size-full overflow-visible" width={size.width} height={size.height} aria-hidden="true">
          {ordered.map((shape) => {
            const active = props.currentTime >= shape.start && props.currentTime <= shape.end;
            // The shape being edited shows finished, so a new one isn't invisible at its start.
            const editing = props.editable && shape.id === props.selectedId;
            const progress = active && !editing ? getShapeProgress(shape, props.currentTime) : 1;
            return (
              <g
                className={props.editable ? "pointer-events-auto cursor-move" : ""}
                data-shape-id={shape.id}
                data-shape-kind={shape.kind}
                key={shape.id}
                opacity={active ? 1 : 0.4}
                {...handlers(shape, "move")}
              >
                <ShapeDrawing shape={shape} width={size.width} height={size.height} scale={scale} progress={progress} step={steps.get(shape.id) ?? 1} />
              </g>
            );
          })}
          {props.editable ? ordered.filter((shape) => shape.id === props.selectedId).map((shape) => (
            <SelectionHandles key={`${shape.id}-handles`} shape={shape} width={size.width} height={size.height} handlers={handlers} />
          )) : null}
        </svg>
      ) : null}
    </div>
  );
}

function ShapeDrawing(props: { shape: ShapeOverlay; width: number; height: number; scale: number; progress: number; step: number }) {
  const { shape, scale } = props;
  const x = shape.x / 100 * props.width;
  const y = shape.y / 100 * props.height;
  const w = shape.width / 100 * props.width;
  const h = shape.height / 100 * props.height;
  const lineWidth = Math.max(1, shape.lineWidth * scale);
  const entrance = getShapeEntrance(shape, props.progress);
  const center = { x: x + w / 2, y: y + h / 2 };
  const transform = entrance.scale !== 1
    ? `translate(${center.x} ${center.y}) scale(${entrance.scale}) translate(${-center.x} ${-center.y})`
    : undefined;
  const radius = getShapeRadius(shape.kind, w, h, scale);

  if (shape.kind === "arrow") {
    const head = { x: x + w, y: y + h };
    const arrow = getArrowGeometry({ x, y }, head, lineWidth);
    return (
      <g opacity={entrance.opacity} transform={transform} fill="none" stroke={shape.color} strokeWidth={lineWidth} strokeLinecap="round" strokeLinejoin="round">
        <path d={`M ${x} ${y} Q ${arrow.control.x} ${arrow.control.y} ${head.x} ${head.y}`} pathLength={1} strokeDasharray={`${entrance.drawn} 1`} />
        <path d={`M ${arrow.arms[0].x} ${arrow.arms[0].y} L ${head.x} ${head.y} L ${arrow.arms[1].x} ${arrow.arms[1].y}`} opacity={entrance.headOpacity} />
        {/* A wider invisible stroke makes the thin line easy to grab. */}
        <path d={`M ${x} ${y} Q ${arrow.control.x} ${arrow.control.y} ${head.x} ${head.y}`} stroke="transparent" strokeWidth={Math.max(14, lineWidth * 2)} />
      </g>
    );
  }
  if (shape.kind === "box") {
    return (
      <g opacity={entrance.opacity} transform={transform}>
        <rect x={x} y={y} width={w} height={h} rx={radius} fill="none" stroke={shape.color} strokeWidth={lineWidth} pathLength={1} strokeDasharray={`${entrance.drawn} 1`} />
        {/* Only the outline is grab-able, so shapes inside the box stay reachable. */}
        <rect x={x} y={y} width={w} height={h} rx={radius} fill="none" stroke="transparent" strokeWidth={Math.max(14, lineWidth * 2)} />
      </g>
    );
  }
  if (shape.kind === "highlight") {
    return (
      <g opacity={entrance.opacity} transform={transform}>
        <clipPath id={`wipe-${shape.id}`}><rect x={x} y={y} width={Math.max(0, w * entrance.drawn)} height={h} /></clipPath>
        <rect x={x} y={y} width={w} height={h} rx={radius} fill={shape.color} fillOpacity={highlightOpacity} clipPath={`url(#wipe-${shape.id})`} />
      </g>
    );
  }
  if (shape.kind === "spotlight") {
    const feather = 3 * scale;
    return (
      <g opacity={entrance.opacity}>
        <mask id={`spot-${shape.id}`}>
          <rect x={-props.width} y={-props.height} width={props.width * 3} height={props.height * 3} fill="white" />
          <rect x={x} y={y} width={w} height={h} rx={radius} fill="black" style={feather > 0.5 ? { filter: `blur(${feather / 2}px)` } : undefined} />
        </mask>
        <rect x={0} y={0} width={props.width} height={props.height} fill="black" fillOpacity={spotlightDim} mask={`url(#spot-${shape.id})`} />
        <rect x={x} y={y} width={w} height={h} fill="transparent" />
      </g>
    );
  }
  const textSize = getShapeTextSize(shape.kind, w, h);
  if (shape.kind === "step") {
    return (
      <g opacity={entrance.opacity} transform={transform}>
        <circle cx={center.x} cy={center.y} r={Math.min(Math.abs(w), Math.abs(h)) / 2} fill={shape.color} />
        <text x={center.x} y={center.y} fill="#ffffff" fontSize={textSize} fontWeight={800} textAnchor="middle" dominantBaseline="central" fontFamily="Inter, ui-sans-serif, system-ui, sans-serif">
          {props.step}
        </text>
      </g>
    );
  }
  return (
    <g opacity={entrance.opacity} transform={transform}>
      <rect x={x} y={y} width={w} height={h} rx={radius} fill={shape.color} />
      <text x={center.x} y={center.y} fill={getContrastTextColor(shape.color)} fontSize={textSize} fontWeight={700} textAnchor="middle" dominantBaseline="central" fontFamily="Inter, ui-sans-serif, system-ui, sans-serif">
        {shape.text ?? ""}
      </text>
    </g>
  );
}

function SelectionHandles(props: {
  shape: ShapeOverlay;
  width: number;
  height: number;
  handlers: (shape: ShapeOverlay, mode: DragMode) => object;
}) {
  const { shape } = props;
  const x = shape.x / 100 * props.width;
  const y = shape.y / 100 * props.height;
  const w = shape.width / 100 * props.width;
  const h = shape.height / 100 * props.height;
  const handle = (cx: number, cy: number, mode: DragMode, cursor: string) => (
    <circle
      className="pointer-events-auto"
      cx={cx}
      cy={cy}
      r={6}
      fill="#ffffff"
      stroke="#7dd3fc"
      strokeWidth={2}
      style={{ cursor }}
      key={mode}
      {...props.handlers(shape, mode)}
    />
  );
  if (shape.kind === "arrow") {
    return <g>{[handle(x, y, "tail", "crosshair"), handle(x + w, y + h, "head", "crosshair")]}</g>;
  }
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} fill="none" stroke="#7dd3fc" strokeWidth={1.5} strokeDasharray="4 3" />
      {handle(x, y, "nw", "nwse-resize")}
      {handle(x + w, y, "ne", "nesw-resize")}
      {handle(x, y + h, "sw", "nesw-resize")}
      {handle(x + w, y + h, "se", "nwse-resize")}
    </g>
  );
}

/** Moves or reshapes a shape by a pointer offset in percent, keeping it inside the frame. */
export function dragShape(box: Box, mode: DragMode, dx: number, dy: number): Box {
  const round = (value: number) => Math.round(value * 100) / 100;
  if (mode === "tail" || mode === "head") {
    const tail = { x: box.x, y: box.y };
    const head = { x: box.x + box.width, y: box.y + box.height };
    const point = mode === "tail" ? tail : head;
    point.x = Math.min(100, Math.max(0, point.x + dx));
    point.y = Math.min(100, Math.max(0, point.y + dy));
    return { x: round(tail.x), y: round(tail.y), width: round(head.x - tail.x), height: round(head.y - tail.y) };
  }
  if (box.width < 0 || box.height < 0) {
    // An arrow moves as a whole: keep both ends inside.
    const minX = Math.min(box.x, box.x + box.width);
    const minY = Math.min(box.y, box.y + box.height);
    const spanX = Math.abs(box.width);
    const spanY = Math.abs(box.height);
    const shiftX = Math.min(100 - spanX, Math.max(0, minX + dx)) - minX;
    const shiftY = Math.min(100 - spanY, Math.max(0, minY + dy)) - minY;
    return { x: round(box.x + shiftX), y: round(box.y + shiftY), width: box.width, height: box.height };
  }
  return resizeBox(box, mode === "move" ? "move" : mode, dx, dy);
}
