/**
 * The Animate tool: keyframes for the camera and text overlays. The values
 * shown are the picked layer's at the playhead; changing one keys it there.
 */
import { Diamond, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  keyframePropertyLabels,
  keyframeProperties,
  readyMoves,
  type KeyframeEasing,
  type KeyframeProperty,
  type KeyframeTarget,
  type ReadyMove
} from "../../../shared/editor-domain";
import { RangeControl } from "../controls";
import { formatSeconds } from "../utils";
import { SectionLabel, Segmented } from "./CanvasShapeSection";

export type AnimatePanelProps = {
  targets: Array<{ id: KeyframeTarget; label: string }>;
  target: KeyframeTarget | null;
  playhead: number;
  values: Record<KeyframeProperty, number> | null;
  keyedHere: Set<KeyframeProperty>;
  keyframeCount: number;
  easing: KeyframeEasing;
  error: string | null;
  onTarget: (target: KeyframeTarget) => void;
  onValue: (property: KeyframeProperty, value: number) => void;
  onToggleKey: (property: KeyframeProperty) => void;
  onEasing: (easing: KeyframeEasing) => void;
  onMove: (move: ReadyMove) => void;
  onClear: () => void;
};

const sliders: Record<KeyframeProperty, { min: number; max: number; step: number; suffix: string; scale: number }> = {
  x: { min: -20, max: 120, step: 0.5, suffix: "%", scale: 1 },
  y: { min: -20, max: 120, step: 0.5, suffix: "%", scale: 1 },
  scale: { min: 10, max: 300, step: 1, suffix: "%", scale: 100 },
  opacity: { min: 0, max: 100, step: 1, suffix: "%", scale: 100 }
};

export function AnimatePanel(props: AnimatePanelProps) {
  const [draft, setDraft] = useState<{ property: KeyframeProperty; value: number } | null>(null);
  const timer = useRef<number | null>(null);
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  // A slider drag becomes one keyframe once it rests, not one per step.
  function change(property: KeyframeProperty, shown: number) {
    const value = shown / sliders[property].scale;
    setDraft({ property, value });
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      latest.current.onValue(property, value);
      setDraft(null);
    }, 220);
  }

  if (props.targets.length === 0) {
    return (
      <div className="grid gap-2 p-4 text-[12.5px] leading-5 text-neutral-400" data-animate-panel>
        <SectionLabel>Animate</SectionLabel>
        <p>Nothing to animate yet. Add a text overlay in the Text tool, or record with your camera.</p>
      </div>
    );
  }

  return (
    <div className="grid content-start gap-3 overflow-y-auto p-4" data-animate-panel>
      <SectionLabel>Animate</SectionLabel>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Layer to animate">
        {props.targets.map((target) => (
          <button
            className={`max-w-full truncate rounded-full border px-3 py-1 text-xs font-bold transition ${props.target === target.id ? "border-white/30 bg-white/[0.14] text-white" : "border-white/10 text-neutral-400 hover:text-white"}`}
            type="button"
            role="radio"
            aria-checked={props.target === target.id}
            data-animate-target={target.id}
            key={target.id}
            onClick={() => props.onTarget(target.id)}
          >
            {target.label}
          </button>
        ))}
      </div>

      {props.target && props.values ? (
        <>
          <div className="flex items-baseline justify-between">
            <span className="text-[13px] font-bold text-white">At the playhead</span>
            <span className="font-mono text-xs text-neutral-400" data-animate-playhead>{formatSeconds(props.playhead)}</span>
          </div>
          {keyframeProperties.map((property) => {
            const slider = sliders[property];
            const value = draft?.property === property ? draft.value : props.values![property];
            const keyed = props.keyedHere.has(property);
            return (
              <div className="flex items-center gap-2" key={property}>
                <div className="min-w-0 flex-1">
                  <RangeControl
                    label={keyframePropertyLabels[property]}
                    min={slider.min}
                    max={slider.max}
                    step={slider.step}
                    value={Math.round(value * slider.scale * 10) / 10}
                    suffix={slider.suffix}
                    onChange={(next) => change(property, next)}
                  />
                </div>
                <button
                  className={`grid size-8 shrink-0 place-items-center rounded-lg border transition ${keyed ? "border-white/40 bg-white text-black" : "border-white/10 text-neutral-400 hover:text-white"}`}
                  type="button"
                  aria-pressed={keyed}
                  aria-label={keyed ? `Remove the ${keyframePropertyLabels[property]} keyframe here` : `Add a ${keyframePropertyLabels[property]} keyframe here`}
                  data-animate-key={property}
                  onClick={() => props.onToggleKey(property)}
                >
                  <Diamond size={13} fill={keyed ? "currentColor" : "none"} />
                </button>
              </div>
            );
          })}
          <div className="grid gap-1.5">
            <span className="text-[12.5px] font-bold text-white">Easing</span>
            <Segmented
              label="Easing"
              value={props.easing}
              data="animate-easing"
              options={[
                { id: "linear", label: "Linear" },
                { id: "smooth", label: "Smooth" },
                { id: "overshoot", label: "Overshoot" },
                { id: "hold", label: "Hold" }
              ]}
              onChange={props.onEasing}
            />
            <p className="text-xs leading-5 text-neutral-500">How each keyframe moves on to the next. Overshoot goes a little past and settles, good for pop-ins.</p>
          </div>
          <div className="grid gap-1.5">
            <span className="text-[12.5px] font-bold text-white">Ready-made moves</span>
            <div className="grid grid-cols-2 gap-1.5">
              {readyMoves.map((move) => (
                <button
                  className="h-8 rounded-lg border border-white/10 bg-white/[0.05] px-2 text-xs font-bold text-white transition hover:bg-white/10"
                  type="button"
                  data-animate-move={move.id}
                  key={move.id}
                  onClick={() => props.onMove(move.id)}
                >
                  {move.label}
                </button>
              ))}
            </div>
            <p className="text-xs leading-5 text-neutral-500">Each starts at the playhead and only adds keyframes, so you can adjust them after.</p>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-neutral-400" data-animate-count>
              {props.keyframeCount === 1 ? "1 keyframe" : `${props.keyframeCount} keyframes`}
            </span>
            <button
              className="inline-flex h-[30px] items-center gap-1.5 rounded-lg border border-white/10 px-3 text-[12.5px] font-semibold text-white transition hover:bg-white/10 disabled:opacity-40"
              type="button"
              disabled={props.keyframeCount === 0}
              onClick={props.onClear}
            >
              <Trash2 size={13} /> Clear keyframes
            </button>
          </div>
          {props.target === "camera" ? (
            <p className="text-xs leading-5 text-neutral-500">Position and size move the camera in bubble layouts; opacity works in every layout.</p>
          ) : null}
          <p className="text-xs leading-5 text-neutral-500">Drag a diamond on the timeline to retime it; right-click it to change its easing.</p>
        </>
      ) : null}
      {props.error ? <p className="text-xs leading-5 text-[#ff8a8a]" role="alert">{props.error}</p> : null}
    </div>
  );
}
