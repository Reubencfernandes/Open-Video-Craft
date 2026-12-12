/**
 * Draws arrows, boxes, highlights, steps, callouts and spotlights into RGBA
 * images for the export. FFmpeg has no vector drawing, so each shape is
 * rasterised here with anti-aliased distance functions, using the same
 * geometry as the preview (shared/editor-domain/shapes.ts), and overlaid.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import {
  getArrowGeometry,
  getQuadraticPoint,
  getShapeEntrance,
  getShapeRadius,
  highlightOpacity,
  shapeEntranceSeconds,
  spotlightDim
} from "../shared/editor-domain";
import type { Point, ShapeOverlay } from "../shared/editor-domain";

export type ShapeImage = { left: number; top: number; width: number; height: number; rgba: Uint8Array };

type Geometry = {
  /** Shape box in output pixels (for an arrow: tail to head). */
  x: number;
  y: number;
  width: number;
  height: number;
  lineWidth: number;
  scale: number;
};

export function getShapeGeometry(shape: ShapeOverlay, frameWidth: number, frameHeight: number): Geometry {
  const scale = frameHeight / 1080;
  return {
    x: shape.x / 100 * frameWidth,
    y: shape.y / 100 * frameHeight,
    width: shape.width / 100 * frameWidth,
    height: shape.height / 100 * frameHeight,
    lineWidth: Math.max(1, shape.lineWidth * scale),
    scale
  };
}

/** The part of the frame a shape can touch, in whole pixels. */
export function getShapeBounds(shape: ShapeOverlay, frameWidth: number, frameHeight: number): { left: number; top: number; width: number; height: number } {
  if (shape.kind === "spotlight") return { left: 0, top: 0, width: frameWidth, height: frameHeight };
  const g = getShapeGeometry(shape, frameWidth, frameHeight);
  let minX = Math.min(g.x, g.x + g.width);
  let maxX = Math.max(g.x, g.x + g.width);
  let minY = Math.min(g.y, g.y + g.height);
  let maxY = Math.max(g.y, g.y + g.height);
  if (shape.kind === "arrow") {
    const arrow = getArrowGeometry({ x: g.x, y: g.y }, { x: g.x + g.width, y: g.y + g.height }, g.lineWidth);
    for (const point of [arrow.control, ...arrow.arms]) {
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y);
      maxY = Math.max(maxY, point.y);
    }
  }
  const pad = g.lineWidth + 2;
  const left = Math.max(0, Math.floor(minX - pad));
  const top = Math.max(0, Math.floor(minY - pad));
  return {
    left,
    top,
    width: Math.max(1, Math.min(frameWidth, Math.ceil(maxX + pad)) - left),
    height: Math.max(1, Math.min(frameHeight, Math.ceil(maxY + pad)) - top)
  };
}

/** The shape at entrance `progress` (0–1), cut to its bounds. */
export function rasterizeShape(shape: ShapeOverlay, frameWidth: number, frameHeight: number, progress: number): ShapeImage {
  const bounds = getShapeBounds(shape, frameWidth, frameHeight);
  const g = getShapeGeometry(shape, frameWidth, frameHeight);
  const entrance = getShapeEntrance(shape, progress);
  const rgba = new Uint8Array(bounds.width * bounds.height * 4);
  const color = shape.kind === "spotlight" ? [0, 0, 0] : hexToRgb(shape.color);
  const center = { x: g.x + g.width / 2, y: g.y + g.height / 2 };
  const coverage = createCoverage(shape, g, entrance.drawn, entrance.headOpacity);
  for (let row = 0; row < bounds.height; row += 1) {
    for (let column = 0; column < bounds.width; column += 1) {
      // Pop scales the shape about its centre: sample the unscaled shape.
      const px = bounds.left + column + 0.5;
      const py = bounds.top + row + 0.5;
      const sx = center.x + (px - center.x) / entrance.scale;
      const sy = center.y + (py - center.y) / entrance.scale;
      const alpha = coverage(sx, sy, entrance.scale) * entrance.opacity;
      if (alpha <= 0) continue;
      const offset = (row * bounds.width + column) * 4;
      rgba[offset] = color[0];
      rgba[offset + 1] = color[1];
      rgba[offset + 2] = color[2];
      rgba[offset + 3] = Math.round(Math.min(1, alpha) * 255);
    }
  }
  return { ...bounds, rgba };
}

function createCoverage(shape: ShapeOverlay, g: Geometry, drawn: number, headOpacity: number): (x: number, y: number, scale: number) => number {
  const stroke = (distance: number, scale: number) => clamp01(g.lineWidth / 2 - distance + 0.5 / scale);
  const fill = (distance: number, scale: number) => clamp01(0.5 / scale - distance);
  if (shape.kind === "arrow") {
    const tail = { x: g.x, y: g.y };
    const head = { x: g.x + g.width, y: g.y + g.height };
    const arrow = getArrowGeometry(tail, head, g.lineWidth);
    const curve = flattenCurve(tail, arrow.control, head, 48);
    const shaft = cutPolyline(curve, drawn);
    return (x, y, scale) => {
      let distance = distanceToPolyline(x, y, shaft);
      let value = stroke(distance, scale);
      if (headOpacity > 0) {
        distance = Math.min(distanceToSegment(x, y, head, arrow.arms[0]), distanceToSegment(x, y, head, arrow.arms[1]));
        value = Math.max(value, stroke(distance, scale) * headOpacity);
      }
      return value;
    };
  }
  const box = { x: g.x, y: g.y, width: g.width, height: g.height };
  const radius = getShapeRadius(shape.kind, g.width, g.height, g.scale);
  if (shape.kind === "box") {
    return (x, y, scale) => {
      const value = stroke(Math.abs(roundedRectDistance(x, y, box, radius)), scale);
      if (value <= 0 || drawn >= 1) return value;
      return perimeterPosition(x, y, box, radius) <= drawn ? value : 0;
    };
  }
  if (shape.kind === "highlight") {
    return (x, y, scale) => {
      const value = fill(roundedRectDistance(x, y, box, radius), scale) * highlightOpacity;
      return drawn >= 1 ? value : value * clamp01(box.x + box.width * drawn - x + 0.5);
    };
  }
  if (shape.kind === "spotlight") {
    const feather = 3 * g.scale;
    return (x, y) => clamp01(roundedRectDistance(x, y, box, radius) / feather + 0.5) * spotlightDim;
  }
  if (shape.kind === "step") {
    const center = { x: g.x + g.width / 2, y: g.y + g.height / 2 };
    const circleRadius = Math.min(Math.abs(g.width), Math.abs(g.height)) / 2;
    return (x, y, scale) => fill(Math.hypot(x - center.x, y - center.y) - circleRadius, scale);
  }
  // Callout: a filled label.
  return (x, y, scale) => fill(roundedRectDistance(x, y, box, radius), scale);
}

/** Signed distance to a rounded rectangle: negative inside. */
export function roundedRectDistance(x: number, y: number, box: { x: number; y: number; width: number; height: number }, radius: number): number {
  const halfWidth = box.width / 2;
  const halfHeight = box.height / 2;
  const qx = Math.abs(x - (box.x + halfWidth)) - (halfWidth - radius);
  const qy = Math.abs(y - (box.y + halfHeight)) - (halfHeight - radius);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

/**
 * Where along the outline a point sits, 0–1, clockwise from the top edge's
 * start, like an SVG <rect> path: the box "draws on" in that order.
 */
export function perimeterPosition(x: number, y: number, box: { x: number; y: number; width: number; height: number }, radius: number): number {
  const width = box.width;
  const height = box.height;
  const perimeter = 2 * (width + height);
  const distances = [
    { edge: 0, d: Math.abs(y - box.y) },
    { edge: 1, d: Math.abs(x - (box.x + width)) },
    { edge: 2, d: Math.abs(y - (box.y + height)) },
    { edge: 3, d: Math.abs(x - box.x) }
  ].sort((a, b) => a.d - b.d);
  const clampX = Math.max(box.x, Math.min(box.x + width, x));
  const clampY = Math.max(box.y, Math.min(box.y + height, y));
  let along: number;
  switch (distances[0].edge) {
    case 0: along = clampX - box.x; break;
    case 1: along = width + (clampY - box.y); break;
    case 2: along = width + height + (box.x + width - clampX); break;
    default: along = 2 * width + height + (box.y + height - clampY); break;
  }
  // An SVG rect's path starts after the top-left corner's curve.
  return (((along - radius) % perimeter) + perimeter) % perimeter / perimeter;
}

function flattenCurve(from: Point, control: Point, to: Point, steps: number): Point[] {
  return Array.from({ length: steps + 1 }, (_, index) => getQuadraticPoint(from, control, to, index / steps));
}

/** The first `fraction` of a polyline by length. */
function cutPolyline(points: Point[], fraction: number): Point[] {
  if (fraction >= 1) return points;
  const lengths = points.slice(1).map((point, index) => Math.hypot(point.x - points[index].x, point.y - points[index].y));
  let remaining = lengths.reduce((sum, value) => sum + value, 0) * Math.max(0, fraction);
  const result = [points[0]];
  for (let index = 0; index < lengths.length; index += 1) {
    if (remaining >= lengths[index]) {
      result.push(points[index + 1]);
      remaining -= lengths[index];
      continue;
    }
    const ratio = lengths[index] > 0 ? remaining / lengths[index] : 0;
    result.push({ x: points[index].x + (points[index + 1].x - points[index].x) * ratio, y: points[index].y + (points[index + 1].y - points[index].y) * ratio });
    break;
  }
  return result;
}

function distanceToPolyline(x: number, y: number, points: Point[]): number {
  if (points.length === 1) return Math.hypot(x - points[0].x, y - points[0].y);
  let best = Number.POSITIVE_INFINITY;
  for (let index = 1; index < points.length; index += 1) best = Math.min(best, distanceToSegment(x, y, points[index - 1], points[index]));
  return best;
}

function distanceToSegment(x: number, y: number, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / lengthSquared)) : 0;
  return Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
}

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function hexToRgb(color: string): [number, number, number] {
  const value = Number.parseInt(color.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/**
 * Writes the shape's frames: one still, or one per output frame through its
 * entrance followed by the finished shape. Returns the FFmpeg input to read.
 */
export async function writeShapeFrames(
  shape: ShapeOverlay,
  frameWidth: number,
  frameHeight: number,
  fps: number,
  directory: string,
  name: string
): Promise<{ input: string[]; left: number; top: number }> {
  const count = shape.animation === "none" ? 1 : Math.max(2, Math.ceil(shapeEntranceSeconds * fps) + 1);
  let image: ShapeImage | null = null;
  for (let index = 0; index < count; index += 1) {
    const progress = count === 1 ? 1 : Math.min(1, index / fps / shapeEntranceSeconds);
    image = rasterizeShape(shape, frameWidth, frameHeight, progress);
    await fs.writeFile(path.join(directory, `${name}-${String(index).padStart(3, "0")}.png`), encodePng(image.width, image.height, image.rgba));
  }
  return {
    input: ["-framerate", String(fps), "-start_number", "0", "-i", path.join(directory, `${name}-%03d.png`)],
    left: image!.left,
    top: image!.top
  };
}

/** A minimal RGBA PNG encoder (no filtering). */
export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let row = 0; row < height; row += 1) {
    rows[row * (width * 4 + 1)] = 0;
    rows.set(rgba.subarray(row * width * 4, (row + 1) * width * 4), row * (width * 4 + 1) + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows, { level: 3 })),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

let crcTable: Uint32Array | null = null;

function crc32(data: Buffer): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let index = 0; index < 256; index += 1) {
      let value = index;
      for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      crcTable[index] = value >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
