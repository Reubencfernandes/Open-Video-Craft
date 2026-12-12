/**
 * Shape geometry and entrance timing shared by the preview (SVG) and the
 * export (rasterised PNGs), so both draw the same curve, head and progress.
 * Sizes are in output pixels; `scale` is frame height / 1080.
 */
import type { ShapeKind, ShapeOverlay } from "./types";

/** "Draw on" and "Pop" both take this long. */
export const shapeEntranceSeconds = 0.4;

export const shapeColorChoices = [
  { label: "Red", value: "#ff4b4b" },
  { label: "Yellow", value: "#facc15" },
  { label: "White", value: "#ffffff" },
  { label: "Blue", value: "#2563eb" },
  { label: "Green", value: "#16a34a" }
] as const;

export const shapeDefaults: Record<ShapeKind, { color: string; lineWidth: number; width: number; height: number; label: string }> = {
  arrow: { color: "#ff4b4b", lineWidth: 6, width: 14, height: -12, label: "Arrow" },
  box: { color: "#ff4b4b", lineWidth: 5, width: 22, height: 14, label: "Box" },
  highlight: { color: "#facc15", lineWidth: 5, width: 24, height: 6, label: "Highlight" },
  step: { color: "#2563eb", lineWidth: 5, width: 3.375, height: 6, label: "Step" },
  callout: { color: "#facc15", lineWidth: 5, width: 22, height: 6.5, label: "Callout" },
  spotlight: { color: "#000000", lineWidth: 5, width: 30, height: 24, label: "Spotlight" }
};

export const highlightOpacity = 0.35;
export const spotlightDim = 0.6;

export function getShapeProgress(shape: Pick<ShapeOverlay, "start" | "animation">, time: number): number {
  if (shape.animation === "none") return 1;
  return Math.max(0, Math.min(1, (time - shape.start) / shapeEntranceSeconds));
}

/** Steps number themselves in time order: delete step 2 and step 3 becomes 2. */
export function getStepNumbers(shapes: ShapeOverlay[]): Map<string, number> {
  const steps = shapes
    .filter((shape) => shape.kind === "step")
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  return new Map(steps.map((shape, index) => [shape.id, index + 1]));
}

/** What an entrance looks like at `progress`: how much is drawn, how opaque and how big. */
export function getShapeEntrance(shape: Pick<ShapeOverlay, "kind" | "animation">, progress: number): {
  drawn: number;
  headOpacity: number;
  opacity: number;
  scale: number;
} {
  if (shape.animation === "pop") {
    return { drawn: 1, headOpacity: 1, opacity: progress, scale: shape.kind === "spotlight" ? 1 : 0.72 + 0.28 * progress };
  }
  if (shape.animation === "draw") {
    if (shape.kind === "arrow") {
      return { drawn: Math.min(1, progress / 0.85), headOpacity: Math.max(0, Math.min(1, (progress - 0.85) / 0.15)), opacity: 1, scale: 1 };
    }
    if (shape.kind === "box" || shape.kind === "highlight") return { drawn: progress, headOpacity: 1, opacity: 1, scale: 1 };
    return { drawn: 1, headOpacity: 1, opacity: progress, scale: 1 };
  }
  return { drawn: 1, headOpacity: 1, opacity: 1, scale: 1 };
}

export type Point = { x: number; y: number };

/**
 * A gently curved arrow: a quadratic curve that bows to the right of its
 * direction of travel by a tenth of its length, ending in an open chevron.
 */
export function getArrowGeometry(tail: Point, head: Point, lineWidth: number): {
  control: Point;
  arms: [Point, Point];
} {
  const dx = head.x - tail.x;
  const dy = head.y - tail.y;
  const length = Math.hypot(dx, dy) || 1;
  const bend = 0.1 * length;
  const control = { x: (tail.x + head.x) / 2 - dy / length * bend, y: (tail.y + head.y) / 2 + dx / length * bend };
  const tangentX = head.x - control.x;
  const tangentY = head.y - control.y;
  const tangentLength = Math.hypot(tangentX, tangentY) || 1;
  const backX = -tangentX / tangentLength;
  const backY = -tangentY / tangentLength;
  const arm = Math.min(length * 0.45, 3.2 * lineWidth + 8);
  const rotate = (angle: number): Point => ({
    x: head.x + arm * (backX * Math.cos(angle) - backY * Math.sin(angle)),
    y: head.y + arm * (backX * Math.sin(angle) + backY * Math.cos(angle))
  });
  return { control, arms: [rotate(Math.PI / 6), rotate(-Math.PI / 6)] };
}

export function getQuadraticPoint(from: Point, control: Point, to: Point, t: number): Point {
  const u = 1 - t;
  return { x: u * u * from.x + 2 * u * t * control.x + t * t * to.x, y: u * u * from.y + 2 * u * t * control.y + t * t * to.y };
}

/** Corner radius of a box, highlight, callout or spotlight, in output pixels. */
export function getShapeRadius(kind: ShapeKind, width: number, height: number, scale: number): number {
  const base = kind === "box" ? 10 : kind === "highlight" ? 6 : kind === "spotlight" ? 14 : Math.min(14, height * 0.22 / scale);
  return Math.min(base * scale, Math.abs(width) / 2, Math.abs(height) / 2);
}

/** Readable text on a callout of this colour. */
export function getContrastTextColor(color: string): string {
  const value = Number.parseInt(color.slice(1), 16);
  const channel = (shift: number) => {
    const c = ((value >> shift) & 255) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
  return luminance > 0.4 ? "#0f172a" : "#ffffff";
}

/** Step number and callout text size, in output pixels, from the shape's box. */
export function getShapeTextSize(kind: ShapeKind, width: number, height: number): number {
  return kind === "step" ? Math.min(Math.abs(width), Math.abs(height)) * 0.56 : Math.abs(height) * 0.42;
}
