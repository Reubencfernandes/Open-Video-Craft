/**
 * Hidden areas that follow the page: reads small grayscale frames of the
 * screen recording with FFmpeg and finds where the hidden box's contents
 * moved to (template matching). The same matching powers the export check
 * that warns when hidden content shows just before or after its area.
 */
import { spawn } from "node:child_process";
import { collectTimelineSources } from "./composition-export";
import { probeMediaSize, resolveFfmpegPath } from "./ffmpeg";
import type { EditorProjectStateFile, ProjectFile } from "../shared/types";
import type { Redaction, RedactionKeyframe, TimelineSegment } from "../shared/editor-domain";

export interface GrayFrames {
  width: number;
  height: number;
  fps: number;
  frames: Uint8Array[];
}

export interface PixelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TrackPoint {
  index: number;
  x: number;
  y: number;
  /** Mean absolute difference per pixel at the best match, 0–255. */
  score: number;
  found: boolean;
}

/** Below this mean difference the box's contents count as the same thing. */
const matchThreshold = 18;
/** Below this, a shifted copy of the box looks the same: that way can't be followed. */
const ambiguousDifference = 4;
/** How much better another spot must match before the box moves there. */
const stayMargin = 6;
const analysisWidth = 320;
const trackFps = 8;
const checkFps = 10;
/** How far before and after an area the export check looks. */
const checkWindow = 3;

/** Reads `duration` seconds of `filePath` from `start` as small gray frames. */
export async function readGrayFrames(
  filePath: string,
  start: number,
  duration: number,
  fps: number,
  size: { width: number; height: number }
): Promise<GrayFrames> {
  const width = analysisWidth;
  const height = Math.max(2, Math.round(width * size.height / size.width / 2) * 2);
  const args = [
    "-v", "error",
    "-ss", Math.max(0, start).toFixed(3),
    "-t", Math.max(0.05, duration).toFixed(3),
    "-i", filePath,
    "-an", "-vf", `fps=${fps},scale=${width}:${height}:flags=area,format=gray`,
    "-f", "rawvideo", "-"
  ];
  const data = await new Promise<Buffer>((resolve, reject) => {
    const child = spawn(resolveFfmpegPath(), args, { windowsHide: true });
    const chunks: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(stderr.trim() || `FFmpeg exited with code ${code}`));
    });
  });
  const frameSize = width * height;
  const frames: Uint8Array[] = [];
  for (let offset = 0; offset + frameSize <= data.length; offset += frameSize) {
    frames.push(new Uint8Array(data.buffer, data.byteOffset + offset, frameSize));
  }
  return { width, height, fps, frames };
}

/** Mean absolute difference between the template and the frame at (x, y). */
function difference(frame: Uint8Array, frameWidth: number, template: Uint8Array, box: PixelBox, x: number, y: number, limit: number): number {
  let total = 0;
  const budget = limit * template.length;
  // Every other pixel is plenty for screen text and keeps the search fast.
  for (let row = 0; row < box.height; row += 1) {
    const frameRow = (y + row) * frameWidth + x;
    const templateRow = row * box.width;
    for (let column = row & 1; column < box.width; column += 2) {
      total += Math.abs(frame[frameRow + column] - template[templateRow + column]);
    }
    if (total * 2 > budget) return Number.POSITIVE_INFINITY;
  }
  return (total * 2) / template.length;
}

export function cutTemplate(frame: Uint8Array, frameWidth: number, box: PixelBox): Uint8Array {
  const template = new Uint8Array(box.width * box.height);
  for (let row = 0; row < box.height; row += 1) {
    template.set(frame.subarray((box.y + row) * frameWidth + box.x, (box.y + row) * frameWidth + box.x + box.width), row * box.width);
  }
  return template;
}

/** Best match for the template near (centerX, centerY): coarse search, then refine. */
export function findTemplate(
  frame: Uint8Array,
  frames: Pick<GrayFrames, "width" | "height">,
  template: Uint8Array,
  box: PixelBox,
  centerX: number,
  centerY: number,
  reach: { x: number; y: number }
): { x: number; y: number; score: number } {
  const maxX = frames.width - box.width;
  const maxY = frames.height - box.height;
  // Lists and tables repeat; of two equally good matches, take the nearer.
  let best = { x: centerX, y: centerY, score: Number.POSITIVE_INFINITY, cost: Number.POSITIVE_INFINITY };
  const consider = (x: number, y: number) => {
    if (x < 0 || y < 0 || x > maxX || y > maxY) return;
    const penalty = 0.12 * (Math.abs(x - centerX) + Math.abs(y - centerY));
    const limit = best.cost === Number.POSITIVE_INFINITY ? 255 : best.cost - penalty;
    if (limit <= 0) return;
    const score = difference(frame, frames.width, template, box, x, y, limit);
    if (score + penalty < best.cost) best = { x, y, score, cost: score + penalty };
  };
  consider(centerX, centerY);
  for (let dy = -reach.y; dy <= reach.y; dy += 2) {
    for (let dx = -reach.x; dx <= reach.x; dx += 2) consider(centerX + dx, centerY + dy);
  }
  const coarse = best;
  const fineX = reach.x > 0 ? 2 : 0;
  const fineY = reach.y > 0 ? 2 : 0;
  for (let dy = -fineY; dy <= fineY; dy += 1) {
    for (let dx = -fineX; dx <= fineX; dx += 1) consider(coarse.x + dx, coarse.y + dy);
  }
  return { x: best.x, y: best.y, score: best.score };
}

/**
 * Which ways the box's own contents can be followed. Plain vertical bars or a
 * flat background look the same moved along them, and following that way
 * would wander, so it's locked.
 */
export function getTrackableAxes(
  frame: Uint8Array,
  frames: Pick<GrayFrames, "width" | "height">,
  template: Uint8Array,
  box: PixelBox,
  reach: { x: number; y: number }
): { x: boolean; y: boolean } {
  const closest = (horizontal: boolean) => {
    let minimum = Number.POSITIVE_INFINITY;
    const limit = horizontal ? reach.x : reach.y;
    for (let shift = 3; shift <= limit; shift += 1) {
      for (const signed of [shift, -shift]) {
        const x = box.x + (horizontal ? signed : 0);
        const y = box.y + (horizontal ? 0 : signed);
        if (x < 0 || y < 0 || x > frames.width - box.width || y > frames.height - box.height) continue;
        minimum = Math.min(minimum, difference(frame, frames.width, template, box, x, y, 255));
      }
    }
    return minimum;
  };
  return { x: closest(true) > ambiguousDifference, y: closest(false) > ambiguousDifference };
}

/** Follows the contents of `box` (taken from the first frame) through every frame. */
export function trackTemplate(frames: GrayFrames, box: PixelBox): TrackPoint[] {
  if (frames.frames.length === 0) return [];
  const template = cutTemplate(frames.frames[0], frames.width, box);
  // A fast scroll moves a page a fifth of the screen between frames at 8 fps.
  const reach = { x: Math.max(8, Math.round(frames.width * 0.04)), y: Math.max(12, Math.round(frames.height * 0.22)) };
  const axes = getTrackableAxes(frames.frames[0], frames, template, box, reach);
  const searchReach = { x: axes.x ? reach.x : 0, y: axes.y ? reach.y : 0 };
  const points: TrackPoint[] = [{ index: 0, x: box.x, y: box.y, score: 0, found: true }];
  let last = { x: box.x, y: box.y };
  for (let index = 1; index < frames.frames.length; index += 1) {
    const frame = frames.frames[index];
    let match = findTemplate(frame, frames, template, box, last.x, last.y, searchReach);
    if (match.x !== last.x || match.y !== last.y) {
      // Stay unless somewhere else is clearly better: a cursor passing over
      // the box, or a line changing inside it, shouldn't pull it away.
      const stay = difference(frame, frames.width, template, box, last.x, last.y, 255);
      if (stay - match.score < stayMargin) match = { x: last.x, y: last.y, score: stay };
    }
    const found = match.score <= matchThreshold;
    // When the contents leave the screen the box stays where it last saw them.
    if (found) last = { x: match.x, y: match.y };
    points.push({ index, x: last.x, y: last.y, score: match.score, found });
  }
  return points;
}

/** Drops keyframes a straight line between their neighbours already gives (within `tolerance`). */
export function simplifyTrack(points: RedactionKeyframe[], tolerance = 0.25): RedactionKeyframe[] {
  if (points.length <= 2) return points;
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let worst = -1;
    let worstError = tolerance;
    for (let index = first + 1; index < last; index += 1) {
      const ratio = (points[index].time - points[first].time) / Math.max(1e-6, points[last].time - points[first].time);
      const x = points[first].x + (points[last].x - points[first].x) * ratio;
      const y = points[first].y + (points[last].y - points[first].y) * ratio;
      const error = Math.max(Math.abs(points[index].x - x), Math.abs(points[index].y - y));
      if (error > worstError) {
        worst = index;
        worstError = error;
      }
    }
    if (worst > 0) {
      keep[worst] = true;
      stack.push([first, worst], [worst, last]);
    }
  }
  return points.filter((_, index) => keep[index]);
}

/** Converts the redaction's percent box into analysis pixels. */
export function toPixelBox(redaction: Pick<Redaction, "x" | "y" | "width" | "height">, frames: Pick<GrayFrames, "width" | "height">): PixelBox {
  const width = Math.max(6, Math.min(frames.width, Math.round(redaction.width / 100 * frames.width)));
  const height = Math.max(4, Math.min(frames.height, Math.round(redaction.height / 100 * frames.height)));
  return {
    x: Math.min(frames.width - width, Math.max(0, Math.round(redaction.x / 100 * frames.width))),
    y: Math.min(frames.height - height, Math.max(0, Math.round(redaction.y / 100 * frames.height))),
    width,
    height
  };
}

/** The video clip on screen at `time`. */
export function findVideoClipAt(segments: readonly TimelineSegment[], time: number): TimelineSegment | null {
  return segments
    .filter((segment) => segment.track === "video" && segment.start <= time + 1e-3 && segment.end > time + 1e-3)
    .sort((a, b) => a.lane - b.lane)[0] ?? null;
}

export interface RedactionSourceInput {
  rootPath: string;
  project: ProjectFile;
  document: Pick<EditorProjectStateFile, "imports"> & { state: { timelineSegments: TimelineSegment[] } };
  resolveUnsavedImport?: (itemId: string) => string | null;
}

async function resolveClipSource(input: RedactionSourceInput, segment: TimelineSegment): Promise<{ path: string; size: { width: number; height: number } } | null> {
  const sources = collectTimelineSources(input.rootPath, input.project, input.document);
  const path = sources.get(segment.itemId)?.path ?? input.resolveUnsavedImport?.(segment.itemId) ?? null;
  if (!path || sources.get(segment.itemId)?.kind === "image") return null;
  const size = await probeMediaSize(path);
  return size ? { path, size } : null;
}

/**
 * Where the area's contents go between its start and end, as keyframes in
 * timeline time. Only the clip under the area's start is followed; past that
 * clip's end the box holds still.
 */
export async function trackRedaction(input: RedactionSourceInput, redaction: Redaction): Promise<RedactionKeyframe[]> {
  const segment = findVideoClipAt(input.document.state.timelineSegments, redaction.start);
  if (!segment) throw new Error("There is no video under this area to follow.");
  const source = await resolveClipSource(input, segment);
  if (!source) throw new Error("The video under this area can't be read.");
  const end = Math.min(redaction.end, segment.end);
  const frames = await readGrayFrames(source.path, segment.sourceStart + redaction.start - segment.start, end - redaction.start, trackFps, source.size);
  const box = toPixelBox(redaction, frames);
  const points = trackTemplate(frames, box).map((point) => ({
    time: Math.round((redaction.start + point.index / frames.fps) * 1000) / 1000,
    x: round2(Math.min(100 - redaction.width, Math.max(0, redaction.x + (point.x - box.x) / frames.width * 100))),
    y: round2(Math.min(100 - redaction.height, Math.max(0, redaction.y + (point.y - box.y) / frames.height * 100)))
  }));
  return simplifyTrack(smoothTrack(points), 0.3).slice(0, 400);
}

/** Evens out whole-pixel steps from the small analysis frames (3-sample average). */
export function smoothTrack(points: RedactionKeyframe[]): RedactionKeyframe[] {
  return points.map((point, index) => {
    if (index === 0 || index === points.length - 1) return point;
    const around = points.slice(index - 1, index + 2);
    return {
      time: point.time,
      x: round2(around.reduce((sum, item) => sum + item.x, 0) / around.length),
      y: round2(around.reduce((sum, item) => sum + item.y, 0) / around.length)
    };
  });
}

export interface RedactionExposure {
  redactionId: string;
  edge: "before" | "after";
  /** Timeline second where the contents first (or last) show uncovered. */
  at: number;
  seconds: number;
}

/**
 * How long the hidden contents are on screen, uncovered, just before the
 * area starts and just after it ends (looking up to three seconds out).
 */
export async function checkRedactionEdges(input: RedactionSourceInput, redaction: Redaction): Promise<RedactionExposure[]> {
  const exposures: RedactionExposure[] = [];
  const firstKey = redaction.track?.[0];
  const lastKey = redaction.track?.at(-1);
  for (const edge of ["before", "after"] as const) {
    const edgeTime = edge === "before" ? redaction.start : redaction.end;
    const box = edge === "before"
      ? { ...redaction, x: firstKey?.x ?? redaction.x, y: firstKey?.y ?? redaction.y }
      : { ...redaction, x: lastKey?.x ?? redaction.x, y: lastKey?.y ?? redaction.y };
    const segment = findVideoClipAt(input.document.state.timelineSegments, edge === "before" ? edgeTime : Math.max(redaction.start, edgeTime - 0.05));
    if (!segment) continue;
    // Stay inside the clip: another clip's picture is a different thing.
    const outsideStart = edge === "before" ? Math.max(segment.start, edgeTime - checkWindow) : edgeTime;
    const outsideEnd = edge === "before" ? edgeTime : Math.min(segment.end, edgeTime + checkWindow);
    if (outsideEnd - outsideStart < 1 / checkFps) continue;
    const source = await resolveClipSource(input, segment);
    if (!source) continue;
    const readStart = edge === "before" ? outsideStart : edgeTime - 1 / checkFps;
    const readEnd = edge === "before" ? edgeTime + 1 / checkFps : outsideEnd;
    const frames = await readGrayFrames(source.path, segment.sourceStart + readStart - segment.start, readEnd - readStart, checkFps, source.size);
    if (frames.frames.length < 2) continue;
    const pixelBox = toPixelBox(box, frames);
    const order = edge === "before" ? [...frames.frames].reverse() : frames.frames;
    const template = cutTemplate(order[0], frames.width, pixelBox);
    const reach = { x: Math.max(6, Math.round(frames.width * 0.03)), y: Math.max(8, Math.round(frames.height * 0.15)) };
    let last = { x: pixelBox.x, y: pixelBox.y };
    let visibleFrames = 0;
    for (let index = 1; index < order.length; index += 1) {
      const match = findTemplate(order[index], frames, template, pixelBox, last.x, last.y, reach);
      if (match.score > matchThreshold) break;
      last = { x: match.x, y: match.y };
      visibleFrames += 1;
    }
    const seconds = Math.round(visibleFrames / frames.fps * 10) / 10;
    if (seconds >= 0.2) {
      exposures.push({
        redactionId: redaction.id,
        edge,
        at: Math.round((edge === "before" ? edgeTime - seconds : edgeTime) * 100) / 100,
        seconds
      });
    }
  }
  return exposures;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
