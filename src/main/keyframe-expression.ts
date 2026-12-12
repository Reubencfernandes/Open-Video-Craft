/**
 * Keyframe curves as FFmpeg expressions in `t`, so the export animates text
 * the way the preview does (shared/editor-domain/keyframes.ts).
 */
import { getKeyframeValue } from "../shared/editor-domain/keyframes";
import type { Keyframe, KeyframeEasing, KeyframeProperty } from "../shared/editor-domain/types";

export type KeyframePoint = Pick<Keyframe, "time" | "value" | "easing">;
export type TextMotion = Partial<Record<KeyframeProperty, KeyframePoint[]>>;

/** Each segment's eased progress, written for FFmpeg's evaluator. */
function easingExpression(easing: KeyframeEasing, progress: string): string {
  switch (easing) {
    case "linear":
      return progress;
    case "smooth":
      return `(${progress})*(${progress})*(3-2*(${progress}))`;
    case "overshoot":
      return `(1+2.70158*pow((${progress})-1,3)+1.70158*pow((${progress})-1,2))`;
    case "hold":
      return "0";
  }
}

function formatNumber(value: number): string {
  return String(Math.round(value * 10000) / 10000);
}

/**
 * The value at `t`: holds before the first keyframe and after the last, and
 * eases between each pair by the earlier keyframe's easing.
 */
export function createKeyframeExpression(track: readonly KeyframePoint[], variable = "t"): string {
  const t = variable;
  if (track.length === 0) return "0";
  if (track.length === 1) return formatNumber(track[0].value);
  let expression = formatNumber(track[track.length - 1].value);
  for (let index = track.length - 2; index >= 0; index -= 1) {
    const from = track[index];
    const to = track[index + 1];
    const span = Math.max(0.001, to.time - from.time);
    const progress = `clip((${t}-${formatNumber(from.time)})/${formatNumber(span)},0,1)`;
    const segment = `${formatNumber(from.value)}+(${formatNumber(to.value - from.value)})*${easingExpression(from.easing, progress)}`;
    expression = `if(lt(${t},${formatNumber(to.time)}),${segment},${expression})`;
  }
  return `if(lt(${t},${formatNumber(track[0].time)}),${formatNumber(track[0].value)},${expression})`;
}

/**
 * A track moved onto the output clock: keyframes outside the exported range
 * are replaced by the value at its edges, then every time is mapped through
 * the speed changes.
 */
export function retimeKeyframeTrack(
  track: readonly KeyframePoint[],
  trimStart: number,
  trimEnd: number,
  mapTime: (time: number) => number
): KeyframePoint[] {
  if (track.length === 0) return [];
  const inside = track.filter((key) => key.time > trimStart && key.time < trimEnd);
  const easingAt = (time: number) => [...track].reverse().find((key) => key.time <= time)?.easing ?? track[0].easing;
  const points: KeyframePoint[] = [
    { time: trimStart, value: getKeyframeValue(track as Keyframe[], trimStart) ?? track[0].value, easing: easingAt(trimStart) },
    ...inside,
    { time: trimEnd, value: getKeyframeValue(track as Keyframe[], trimEnd) ?? track[track.length - 1].value, easing: "hold" }
  ];
  return points.map((point) => ({ ...point, time: mapTime(point.time) }));
}
