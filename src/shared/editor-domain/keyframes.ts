/**
 * Keyframe animation: values for the camera and text overlays that change
 * over time. Each keyframe's easing says how the value travels to the next
 * one. The preview reads values through getKeyframeValue; the export builds
 * the same curves as FFmpeg expressions (main/keyframe-expression.ts).
 */
import type { Keyframe, KeyframeEasing, KeyframeProperty, KeyframeTarget, TextOverlay } from "./types";

export const keyframeProperties: KeyframeProperty[] = ["x", "y", "scale", "opacity"];
export const keyframeEasings: KeyframeEasing[] = ["linear", "smooth", "overshoot", "hold"];
export const keyframePropertyLabels: Record<KeyframeProperty, string> = {
  x: "Position X",
  y: "Position Y",
  scale: "Scale",
  opacity: "Opacity"
};
/** Allowed values; x and y may leave the frame so things can slide in. */
export const keyframeRanges: Record<KeyframeProperty, [number, number]> = {
  x: [-50, 150],
  y: [-50, 150],
  scale: [0.1, 5],
  opacity: [0, 1]
};
/** easeOutBack: goes about 10 % past, then settles. */
const overshoot = 1.70158;

export type ReadyMove = "slide-in" | "pop-in" | "to-centre" | "push-in" | "fade-out" | "shake";
export const readyMoves: Array<{ id: ReadyMove; label: string }> = [
  { id: "slide-in", label: "Slide in" },
  { id: "pop-in", label: "Pop in" },
  { id: "to-centre", label: "Move to centre" },
  { id: "push-in", label: "Slow push-in" },
  { id: "fade-out", label: "Fade out" },
  { id: "shake", label: "Shake" }
];

export function isKeyframeTarget(value: unknown): value is KeyframeTarget {
  return value === "camera" || (typeof value === "string" && /^text:.+/.test(value));
}

export function isKeyframe(value: unknown): value is Keyframe {
  if (!value || typeof value !== "object") return false;
  const key = value as Partial<Keyframe>;
  if (!isKeyframeTarget(key.target) || !keyframeProperties.includes(key.property as KeyframeProperty)) return false;
  if (!keyframeEasings.includes(key.easing as KeyframeEasing)) return false;
  const [min, max] = keyframeRanges[key.property as KeyframeProperty];
  return typeof key.time === "number" && Number.isFinite(key.time) && key.time >= 0 &&
    typeof key.value === "number" && Number.isFinite(key.value) && key.value >= min && key.value <= max;
}

/** One target's keyframes for one property, in time order. */
export function getKeyframeTrack(keyframes: readonly Keyframe[] | undefined, target: KeyframeTarget, property: KeyframeProperty): Keyframe[] {
  return (keyframes ?? [])
    .filter((key) => key.target === target && key.property === property)
    .sort((a, b) => a.time - b.time);
}

/** Eased progress 0..1 (overshoot runs past 1 on the way). */
export function applyKeyframeEasing(easing: KeyframeEasing, progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  switch (easing) {
    case "linear":
      return p;
    case "smooth":
      return p * p * (3 - 2 * p);
    case "overshoot":
      return 1 + (overshoot + 1) * (p - 1) ** 3 + overshoot * (p - 1) ** 2;
    case "hold":
      return p >= 1 ? 1 : 0;
  }
}

/** The value at `time`, or null when the property has no keyframes. */
export function getKeyframeValue(track: readonly Keyframe[], time: number): number | null {
  if (track.length === 0) return null;
  if (time <= track[0].time) return track[0].value;
  for (let index = 1; index < track.length; index += 1) {
    const previous = track[index - 1];
    const next = track[index];
    if (time >= next.time) continue;
    const progress = (time - previous.time) / Math.max(0.001, next.time - previous.time);
    return previous.value + (next.value - previous.value) * applyKeyframeEasing(previous.easing, progress);
  }
  return track[track.length - 1].value;
}

/** Every animated property of a target at `time`. */
export function getAnimatedValues(
  keyframes: readonly Keyframe[] | undefined,
  target: KeyframeTarget,
  time: number
): Partial<Record<KeyframeProperty, number>> {
  const values: Partial<Record<KeyframeProperty, number>> = {};
  for (const property of keyframeProperties) {
    const value = getKeyframeValue(getKeyframeTrack(keyframes, target, property), time);
    if (value !== null) values[property] = value;
  }
  return values;
}

/** A text overlay as it looks at `time`: position, size and opacity follow its keyframes. */
export function animateTextOverlay(overlay: TextOverlay, keyframes: readonly Keyframe[] | undefined, time: number): TextOverlay {
  const values = getAnimatedValues(keyframes, `text:${overlay.id}`, time);
  if (Object.keys(values).length === 0) return overlay;
  return {
    ...overlay,
    x: values.x ?? overlay.x,
    y: values.y ?? overlay.y,
    size: values.scale !== undefined ? overlay.size * values.scale : overlay.size,
    opacity: values.opacity !== undefined ? (overlay.opacity ?? 100) * values.opacity : overlay.opacity
  };
}

/**
 * Keyframes for a ready-made move starting at `time`, from the target's
 * values there. Each is ordinary keyframes, so it can be adjusted after.
 */
export function createReadyMove(
  move: ReadyMove,
  time: number,
  base: { x: number; y: number; scale: number; opacity: number }
): Array<{ property: KeyframeProperty; time: number; value: number; easing: KeyframeEasing }> {
  const at = (offset: number) => round(time + offset);
  switch (move) {
    case "slide-in":
      return [
        { property: "x", time: at(0), value: clamp("x", base.x - 30), easing: "smooth" },
        { property: "x", time: at(0.6), value: base.x, easing: "smooth" },
        { property: "opacity", time: at(0), value: 0, easing: "smooth" },
        { property: "opacity", time: at(0.4), value: base.opacity, easing: "smooth" }
      ];
    case "pop-in":
      return [
        { property: "scale", time: at(0), value: clamp("scale", base.scale * 0.6), easing: "overshoot" },
        { property: "scale", time: at(0.45), value: base.scale, easing: "smooth" },
        { property: "opacity", time: at(0), value: 0, easing: "linear" },
        { property: "opacity", time: at(0.2), value: base.opacity, easing: "linear" }
      ];
    case "to-centre":
      return [
        { property: "x", time: at(0), value: base.x, easing: "smooth" },
        { property: "x", time: at(1), value: 50, easing: "smooth" },
        { property: "y", time: at(0), value: base.y, easing: "smooth" },
        { property: "y", time: at(1), value: 50, easing: "smooth" }
      ];
    case "push-in":
      return [
        { property: "scale", time: at(0), value: base.scale, easing: "linear" },
        { property: "scale", time: at(3), value: clamp("scale", base.scale * 1.15), easing: "linear" }
      ];
    case "fade-out":
      return [
        { property: "opacity", time: at(0), value: base.opacity, easing: "smooth" },
        { property: "opacity", time: at(0.6), value: 0, easing: "smooth" }
      ];
    case "shake":
      return [0, 1.5, -1.5, 1.2, -1.2, 0.6, -0.6, 0].map((offset, index) => ({
        property: "x" as const,
        time: at(index * 0.06),
        value: clamp("x", base.x + offset),
        easing: "linear" as const
      }));
  }
}

/** Adds or replaces keyframes (same target, property and time), keeping each track in time order. */
export function mergeKeyframes(existing: readonly Keyframe[], added: readonly Keyframe[], replaceProperties = false): Keyframe[] {
  const cleared = replaceProperties
    ? existing.filter((key) => !added.some((next) => next.target === key.target && next.property === key.property))
    : existing;
  const kept = cleared.filter((key) => !added.some((next) =>
    next.target === key.target && next.property === key.property && Math.abs(next.time - key.time) < 0.01
  ));
  return [...kept, ...added].sort((a, b) => a.target.localeCompare(b.target) || a.property.localeCompare(b.property) || a.time - b.time);
}

export function clampKeyframeValue(property: KeyframeProperty, value: number): number {
  return clamp(property, value);
}

function clamp(property: KeyframeProperty, value: number): number {
  const [min, max] = keyframeRanges[property];
  return round(Math.min(max, Math.max(min, value)));
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
