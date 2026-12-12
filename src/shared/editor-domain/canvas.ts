/**
 * Vertical and square videos: the project's frame shape, each shape's own
 * layout, and where the crop sits over time. The edit is always composed as a
 * 16:9 picture; a narrower shape either fits it whole over a blurred fill or
 * crops a window from it that can move between framing points. The preview
 * and the export share this geometry.
 */
import type {
  CanvasCamera,
  CanvasLayout,
  CanvasSettings,
  CanvasShape,
  FramingPoint,
  ScreenFraming
} from "./types";

export const canvasShapes: CanvasShape[] = ["wide", "tall", "square", "portrait"];
export const canvasShapeLabels: Record<CanvasShape, string> = { wide: "16:9", tall: "9:16", square: "1:1", portrait: "4:5" };
export const canvasShapeSizes: Record<CanvasShape, string> = {
  wide: "1920 × 1080",
  tall: "1080 × 1920",
  square: "1080 × 1080",
  portrait: "1080 × 1350"
};
/** Added to the file name when a shape is exported beside the main one. */
export const canvasShapeFileSuffix: Record<CanvasShape, string> = { wide: "", tall: "-vertical", square: "-square", portrait: "-portrait" };
/** Beside a file the user picked, every other shape needs a suffix, 16:9 too. */
export function getExtraShapeFileSuffix(shape: CanvasShape): string {
  return canvasShapeFileSuffix[shape] || "-wide";
}
export const extraShapeFileSuffixes = (["wide", "tall", "square", "portrait"] as const).map(getExtraShapeFileSuffix);
export const screenFramings: ScreenFraming[] = ["fit", "follow", "crop"];
export const canvasCameras: CanvasCamera[] = ["bubble", "band", "hidden"];
export const defaultFramingSmoothing = 0.6;
/** Most framing points one layout keeps; the export builds one expression from them. */
export const maxFramingPoints = 80;

export const defaultCanvasSettings: CanvasSettings = { shape: "wide", layouts: {} };

/** Width over height. */
export function getCanvasAspect(shape: CanvasShape): number {
  return shape === "tall" ? 9 / 16 : shape === "square" ? 1 : shape === "portrait" ? 4 / 5 : 16 / 9;
}

export function createCanvasLayout(): CanvasLayout {
  return { screen: "fit", x: 50, camera: "bubble", points: [], smoothing: defaultFramingSmoothing };
}

/** The layout a shape uses; 16:9 uses the normal Layout tool and has none. */
export function getCanvasLayout(settings: CanvasSettings | null | undefined, shape: CanvasShape): CanvasLayout | null {
  if (shape === "wide") return null;
  return settings?.layouts[shape] ?? createCanvasLayout();
}

/** The share of the 16:9 picture's width a cropping shape shows. */
export function getFramingWindow(shape: CanvasShape): number {
  return Math.min(1, getCanvasAspect(shape) / (16 / 9));
}

/**
 * A value that holds at each point, then glides to the next one over the
 * `smoothing` seconds before it, eased in and out (smoothstep). The export
 * builds the same curve as an FFmpeg expression.
 */
export function interpolateFraming(points: ReadonlyArray<{ time: number; value: number }>, smoothing: number, time: number): number {
  if (time <= points[0].time) return points[0].value;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const point = points[index];
    if (time >= point.time) continue;
    const start = Math.max(previous.time, point.time - smoothing);
    if (time <= start) return previous.value;
    const progress = (time - start) / Math.max(0.001, point.time - start);
    return previous.value + (point.value - previous.value) * smoothstep(progress);
  }
  return points[points.length - 1].value;
}

/** The crop window's left edge as a share of the picture width, kept inside the picture. */
export function getFramingOffset(centre: number, window: number): number {
  return Math.min(Math.max(centre / 100 - window / 2, 0), Math.max(0, 1 - window));
}

/** Each framing point as the crop's left edge (share of the picture width). */
export function getFramingOffsets(layout: CanvasLayout, shape: CanvasShape): Array<{ time: number; value: number }> {
  const window = getFramingWindow(shape);
  if (layout.screen === "fit" || layout.points.length === 0) return [{ time: 0, value: getFramingOffset(layout.x, window) }];
  return layout.points.map((point) => ({ time: point.time, value: getFramingOffset(point.x, window) }));
}

/** The crop's left edge at `time`, as a share of the picture width. */
export function getFramingOffsetAt(layout: CanvasLayout, shape: CanvasShape, time: number): number {
  return interpolateFraming(getFramingOffsets(layout, shape), layout.smoothing, time);
}

/**
 * Framing points that keep the pointer in view, like a camera operator: the
 * crop stays put while the pointer moves inside its middle, and glides to it
 * when it nears an edge or clicks outside the middle. Moves come no closer
 * than `minGap` seconds apart, except for clicks.
 */
export function planFollowFraming(
  positions: ReadonlyArray<{ time: number; x: number; click: boolean }>,
  window: number,
  smoothing = defaultFramingSmoothing,
  minGap = 1.2
): FramingPoint[] {
  if (positions.length === 0 || window >= 1) return [];
  const half = window * 50;
  const clampCentre = (x: number) => Math.min(100 - half, Math.max(half, x));
  const points: FramingPoint[] = [{ time: 0, x: round(clampCentre(positions[0].x)) }];
  let centre = points[0].x;
  for (const position of positions) {
    const distance = Math.abs(position.x - centre);
    // Clicks must sit well inside the window; plain moves only when near its edge.
    const limit = position.click ? half * 0.6 : half * 0.8;
    if (distance <= limit) continue;
    const last = points[points.length - 1];
    if (!position.click && position.time - last.time < minGap) continue;
    const next = round(clampCentre(position.x));
    // The glide has to finish by the moment the pointer gets there.
    const time = round(Math.max(position.time, last.time + Math.min(smoothing, 0.3)));
    if (time - last.time < 0.05) {
      last.x = next;
    } else {
      points.push({ time, x: next });
    }
    centre = next;
    if (points.length >= maxFramingPoints) break;
  }
  return points;
}

export function isCanvasSettings(value: unknown): value is CanvasSettings {
  if (!value || typeof value !== "object") return false;
  const settings = value as Partial<CanvasSettings>;
  if (!canvasShapes.includes(settings.shape as CanvasShape)) return false;
  if (!settings.layouts || typeof settings.layouts !== "object") return false;
  return Object.entries(settings.layouts).every(([shape, layout]) =>
    shape !== "wide" && canvasShapes.includes(shape as CanvasShape) && isCanvasLayout(layout)
  );
}

function isCanvasLayout(value: unknown): value is CanvasLayout {
  if (!value || typeof value !== "object") return false;
  const layout = value as Partial<CanvasLayout>;
  return screenFramings.includes(layout.screen as ScreenFraming) &&
    isPercent(layout.x) &&
    canvasCameras.includes(layout.camera as CanvasCamera) &&
    typeof layout.smoothing === "number" && layout.smoothing >= 0 && layout.smoothing <= 3 &&
    Array.isArray(layout.points) && layout.points.length <= maxFramingPoints &&
    layout.points.every((point, index, all) =>
      point && typeof point.time === "number" && Number.isFinite(point.time) && point.time >= 0 && isPercent(point.x) &&
      (index === 0 || point.time > all[index - 1].time)
    );
}

/** Points sorted by time, one per moment, percent clamped. */
export function normalizeFramingPoints(points: readonly FramingPoint[]): FramingPoint[] {
  const sorted = points
    .filter((point) => Number.isFinite(point.time) && Number.isFinite(point.x))
    .map((point) => ({ time: round(Math.max(0, point.time)), x: round(Math.min(100, Math.max(0, point.x))) }))
    .sort((a, b) => a.time - b.time);
  const unique: FramingPoint[] = [];
  for (const point of sorted) {
    const last = unique[unique.length - 1];
    if (last && point.time - last.time < 0.01) last.x = point.x;
    else unique.push(point);
  }
  return unique.slice(0, maxFramingPoints);
}

function isPercent(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

function smoothstep(value: number): number {
  const clamped = Math.min(1, Math.max(0, value));
  return clamped * clamped * (3 - 2 * clamped);
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
