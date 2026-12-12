/**
 * Top of the Layout tool: the video's shape (16:9, 9:16, 1:1, 4:5) and, for
 * the narrower shapes, that shape's own layout: whether the screen fits or
 * fills the frame, where the camera goes, and the framing points of the crop.
 */
import { Diamond, RotateCcw } from "lucide-react";
import { RangeControl } from "../controls";
import {
  canvasShapeLabels,
  canvasShapes,
  canvasShapeSizes,
  type CanvasCamera,
  type CanvasLayout,
  type CanvasShape,
  type ScreenFraming
} from "../../../shared/editor-domain";

const framingOptions: Array<{ id: ScreenFraming; label: string }> = [
  { id: "fit", label: "Fit" },
  { id: "follow", label: "Fill + follow" },
  { id: "crop", label: "Crop" }
];
const cameraOptions: Array<{ id: CanvasCamera; label: string }> = [
  { id: "bubble", label: "Bubble" },
  { id: "band", label: "Top band" },
  { id: "hidden", label: "Hidden" }
];

export type CanvasShapeSectionProps = {
  shape: CanvasShape;
  layout: CanvasLayout | null;
  hasPointer: boolean;
  hasCamera: boolean;
  safeAreas: boolean;
  error: string | null;
  onShape: (shape: CanvasShape) => void;
  onLayout: (patch: Partial<Pick<CanvasLayout, "screen" | "x" | "camera" | "smoothing">>) => void;
  onFollow: () => void;
  onResetFraming: () => void;
  /** Keeps the framing at the playhead as a point, so the crop can change later on. */
  onAddPoint: () => void;
  onSafeAreas: (on: boolean) => void;
};

export function CanvasShapeSection(props: CanvasShapeSectionProps) {
  const layout = props.layout;
  return (
    <section className="grid gap-3 border-b border-white/[0.06] pb-4" data-canvas-section>
      <div className="flex items-center justify-between gap-3">
        <SectionLabel>Canvas shape</SectionLabel>
        <span className="text-[11.5px] tabular-nums text-[#8a8a8a]" data-canvas-size>{canvasShapeSizes[props.shape]}</span>
      </div>
      <Segmented
        label="Canvas shape"
        value={props.shape}
        options={canvasShapes.map((shape) => ({ id: shape, label: canvasShapeLabels[shape] }))}
        data="canvas-shape"
        onChange={props.onShape}
      />

      {layout ? (
        <>
          <div className="grid gap-2" data-canvas-screen>
            <span className="text-xs font-extrabold text-slate-400">Screen</span>
            <Segmented
              label="Screen framing"
              value={layout.screen}
              options={framingOptions.map((option) => ({ ...option, disabled: option.id === "follow" && !props.hasPointer }))}
              data="canvas-screen"
              onChange={(screen) => (screen === "follow" ? props.onFollow() : props.onLayout({ screen }))}
            />
            <p className="m-0 text-[11.5px] leading-4 text-[#8a8a8a]" data-canvas-note>{describeFraming(layout, props.hasPointer)}</p>
            {layout.screen !== "fit" && layout.points.length === 0 ? (
              <RangeControl label="Position" min={0} max={100} step={1} value={layout.x} suffix="%" onChange={(x) => props.onLayout({ x })} />
            ) : null}
            {layout.screen !== "fit" ? (
              <button
                className="inline-flex h-[30px] items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition hover:bg-white/10"
                type="button"
                data-canvas-add-point
                onClick={props.onAddPoint}
              >
                <Diamond size={13} /> Add point at playhead
              </button>
            ) : null}
            {layout.screen !== "fit" && layout.points.length > 0 ? (
              <div className="grid gap-2" data-canvas-points>
                <RangeControl
                  label="Smooth"
                  min={0}
                  max={2}
                  step={0.1}
                  value={layout.smoothing}
                  formatValue={(value) => `${value.toFixed(1)} s`}
                  onChange={(smoothing) => props.onLayout({ smoothing })}
                />
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[12px] text-[#a3a3a3]">{`${layout.points.length} framing point${layout.points.length === 1 ? "" : "s"}`}</span>
                  <button
                    className="inline-flex h-[28px] items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.06] px-2.5 text-[12px] font-semibold text-white transition hover:bg-white/10"
                    type="button"
                    data-canvas-reset
                    onClick={props.onResetFraming}
                  >
                    <RotateCcw size={13} /> Reset to centre
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <div className="grid gap-2" data-canvas-camera>
            <span className="text-xs font-extrabold text-slate-400">Camera</span>
            <Segmented
              label="Camera placement"
              value={layout.camera}
              options={cameraOptions.map((option) => ({ ...option, disabled: !props.hasCamera }))}
              data="canvas-camera"
              onChange={(camera) => props.onLayout({ camera })}
            />
            <p className="m-0 text-[11.5px] leading-4 text-[#8a8a8a]">
              {props.hasCamera ? "The export puts the camera in the same place." : "This project has no camera recording."}
            </p>
          </div>

          <div className="flex items-center justify-between gap-3" data-canvas-guides>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-white">Show safe areas</div>
              <div className="mt-0.5 text-[11.5px] leading-4 text-[#8a8a8a]">Where Shorts and Reels put their buttons</div>
            </div>
            <button
              className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors ${props.safeAreas ? "bg-[#ff4b4b]" : "bg-white/[0.16]"}`}
              type="button"
              role="switch"
              aria-checked={props.safeAreas}
              aria-label="Show safe areas"
              onClick={() => props.onSafeAreas(!props.safeAreas)}
            >
              <span className={`absolute top-0.5 size-[18px] rounded-full bg-white transition-[left] duration-150 ${props.safeAreas ? "left-[18px]" : "left-0.5"}`} />
            </button>
          </div>
        </>
      ) : (
        <p className="m-0 text-[11.5px] leading-4 text-[#8a8a8a]">Pick 9:16, 1:1 or 4:5 for Shorts, Reels and posts. Each shape keeps its own layout.</p>
      )}
      {props.error ? <p className="m-0 text-[12px] leading-[18px] text-[#ff8a8a]" data-canvas-error>{props.error}</p> : null}
    </section>
  );
}

function describeFraming(layout: CanvasLayout, hasPointer: boolean): string {
  if (layout.screen === "fit") {
    return hasPointer
      ? "The whole picture, over a blurred copy of itself."
      : "The whole picture, over a blurred copy of itself. Following the cursor needs a recording made with this version.";
  }
  if (layout.screen === "follow") return "Fills the frame and glides to keep the cursor in view. Drag the preview to adjust a point.";
  return layout.points.length > 0
    ? "Fills the frame. Drag the preview sideways to move the point at the playhead, or to add one there."
    : "Fills the frame. Drag the preview sideways to frame it. To move the crop during the video, add points.";
}

export function Segmented<T extends string>(props: {
  label: string;
  value: T;
  data: string;
  options: Array<{ id: T; label: string; disabled?: boolean }>;
  onChange: (value: T) => void;
}) {
  return (
    <div
      className="grid gap-1 rounded-lg bg-white/[0.05] p-1"
      style={{ gridTemplateColumns: `repeat(${props.options.length}, minmax(0, 1fr))` }}
      role="radiogroup"
      aria-label={props.label}
    >
      {props.options.map((option) => (
        <button
          className={`h-8 min-w-0 truncate rounded-md px-1 text-xs font-extrabold transition disabled:cursor-not-allowed disabled:opacity-40 ${props.value === option.id ? "bg-white/[0.14] text-white" : "text-neutral-400 hover:text-white"}`}
          type="button"
          role="radio"
          aria-checked={props.value === option.id}
          {...{ [`data-${props.data}`]: option.id }}
          disabled={option.disabled}
          key={option.id}
          onClick={() => props.onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function SectionLabel(props: { children: string }) {
  return <span className="truncate text-xs font-extrabold uppercase tracking-[0.05em] text-[#62748e]">{props.children}</span>;
}
