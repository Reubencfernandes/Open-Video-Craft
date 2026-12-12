/**
 * The layout in the export, drawn as the preview draws it: the background,
 * the screen (every main clip) in its frame with rounded corners, and the
 * camera with its shape, border and keyframes. The screen's clips are
 * composed at the frame's own size first (so zoom, clicks and hidden areas
 * keep working on the picture), then laid on the background here.
 *
 * On a 9:16, 1:1 or 4:5 export the camera can sit in a band or bubble of the
 * finished frame instead (renderer/editor/CanvasViewport.tsx); that layer is
 * built here too and placed by the finishing filters.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import type { CameraContentTransform, CameraShape } from "../shared/editor-domain/types";
import {
  cameraRoundedRadius,
  previewReferenceWidth,
  type CompositionScreen,
  type PercentFrame
} from "../shared/editor-domain/layout-presets";
import { createKeyframeExpression, type KeyframePoint } from "./keyframe-expression";
import { rasterizeOverlayShape } from "./overlay-filters";
import { encodePng } from "./shape-raster";

export type TimelineCompositionBackground =
  | { kind: "image"; path: string; shade: [number, number] | null }
  | { kind: "gradient"; angle: number; colors: string[] };

export interface CameraStagePlacement {
  on: "stage";
  box: PercentFrame;
  shape: CameraShape;
  /** Width in preview pixels. */
  border: { width: number; color: string } | null;
  /** Keyframes on the trimmed timeline's clock: centre (percent of the frame), size factor, opacity. */
  motion?: { x?: KeyframePoint[]; y?: KeyframePoint[]; scale?: KeyframePoint[]; opacity?: KeyframePoint[] };
}

export interface TimelineCompositionCamera {
  path: string;
  /** Where the camera plays, on the trimmed timeline's clock (before speed changes). */
  pieces: Array<{ start: number; end: number; sourceStart: number }>;
  /** The same stretches on the output clock, for a camera on the finished frame. */
  outputWindows: Array<[number, number]>;
  content: CameraContentTransform;
  placement: CameraStagePlacement | { on: "frame"; region: "band" | "bubble" };
}

export interface TimelineCompositionLayout {
  background: TimelineCompositionBackground | null;
  screen: CompositionScreen;
  camera: TimelineCompositionCamera | null;
}

type Context = {
  filters: string[];
  args: string[];
  fps: number;
  /** Length of the trimmed timeline, in seconds. */
  duration: number;
  directory: string;
  nextInput: () => number;
};

/** The bubble's size and margins in a tall, square or portrait frame, as CanvasViewport draws it. */
const frameBubble = { width: 0.34, right: 0.06, bottom: 0.05, ring: 2 / 400 };
const frameBandHeight = 0.3;
/** Largest side the screen's clips are composed at, so a big screen resize stays affordable. */
const maxScreenSide = 4096;

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

function formatNumber(value: number): string {
  return String(Math.round(value * 10000) / 10000);
}

/** Preview pixels at an export frame width. */
function previewPixels(value: number, frameWidth: number): number {
  return value * frameWidth / previewReferenceWidth;
}

/** The screen's box in pixels of the stage, and its corner radius. */
export function getScreenRect(screen: CompositionScreen, width: number, height: number): {
  x: number; y: number; width: number; height: number; radius: number;
} {
  let boxWidth = width * screen.box.width / 100;
  let boxHeight = height * screen.box.height / 100;
  const shrink = Math.min(1, maxScreenSide / Math.max(boxWidth, boxHeight));
  const centreX = width * (screen.box.x + screen.box.width / 2) / 100;
  const centreY = height * (screen.box.y + screen.box.height / 2) / 100;
  boxWidth = even(boxWidth * shrink);
  boxHeight = even(boxHeight * shrink);
  return {
    x: Math.round(centreX - boxWidth / 2),
    y: Math.round(centreY - boxHeight / 2),
    width: boxWidth,
    height: boxHeight,
    radius: Math.min(Math.round(previewPixels(screen.radius, width)), Math.floor(Math.min(boxWidth, boxHeight) / 2))
  };
}

/** Whether the screen covers the whole stage, so no background shows. */
export function screenFillsStage(rect: ReturnType<typeof getScreenRect>, width: number, height: number): boolean {
  return rect.radius === 0 && rect.x <= 0 && rect.y <= 0 && rect.x + rect.width >= width && rect.y + rect.height >= height;
}

function parseColor(color: string): [number, number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (hex) {
    const value = Number.parseInt(hex[1], 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255, 1];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[/,]\s*([\d.]+))?\s*\)$/i.exec(color.trim());
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  return [0, 0, 0, 1];
}

/**
 * A CSS linear-gradient with evenly spaced stops, as RGBA pixels. The angle
 * follows CSS: 0 points up, 90 to the right.
 */
export function rasterizeLinearGradient(width: number, height: number, angle: number, colors: string[]): Uint8Array {
  const stops = colors.map(parseColor);
  const radians = angle * Math.PI / 180;
  const dx = Math.sin(radians);
  const dy = -Math.cos(radians);
  const length = Math.abs(width * dx) + Math.abs(height * dy) || 1;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const along = Math.min(1, Math.max(0, ((x + 0.5 - width / 2) * dx + (y + 0.5 - height / 2) * dy) / length + 0.5));
      const position = along * (stops.length - 1);
      const index = Math.min(stops.length - 2, Math.floor(position));
      const mix = stops.length === 1 ? 0 : position - Math.max(0, index);
      const from = stops[Math.max(0, index)];
      const to = stops[Math.min(stops.length - 1, Math.max(0, index) + 1)];
      const offset = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        rgba[offset + channel] = Math.round(from[channel] + (to[channel] - from[channel]) * mix);
      }
      rgba[offset + 3] = Math.round((from[3] + (to[3] - from[3]) * mix) * 255);
    }
  }
  return rgba;
}

/** A still picture repeated for the whole timeline, decoded once. */
function loopStill(context: Context, source: string, output: string, chain = ""): void {
  context.filters.push(
    `${source}${chain}loop=loop=-1:size=1:start=0,setpts=N/(${context.fps}*TB),fps=${context.fps},` +
    `trim=duration=${formatNumber(context.duration)}[${output}]`
  );
}

async function writeStill(context: Context, name: string, width: number, height: number, rgba: Uint8Array): Promise<number> {
  const file = path.join(context.directory, `${name}.png`);
  await fs.writeFile(file, encodePng(width, height, rgba));
  context.args.push("-i", file);
  return context.nextInput();
}

async function appendBackground(context: Context, background: TimelineCompositionBackground | null, width: number, height: number): Promise<string> {
  if (background?.kind === "gradient") {
    const input = await writeStill(context, "layout-background", width, height, rasterizeLinearGradient(width, height, background.angle, background.colors));
    loopStill(context, `[${input}:v]`, "lbg", "format=yuv420p,");
    return "lbg";
  }
  if (background?.kind === "image") {
    context.args.push("-i", background.path);
    const input = context.nextInput();
    context.filters.push(
      `[${input}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,format=rgba[lbgpic]`
    );
    let picture = "lbgpic";
    if (background.shade) {
      const shade = await writeStill(context, "layout-shade", width, height, rasterizeLinearGradient(width, height, 135, [
        `rgb(0 0 0 / ${background.shade[0]})`,
        `rgb(0 0 0 / ${background.shade[1]})`
      ]));
      context.filters.push(`[lbgpic][${shade}:v]overlay=0:0:format=auto[lbgshaded]`);
      picture = "lbgshaded";
    }
    loopStill(context, `[${picture}]`, "lbg", "format=yuv420p,");
    return "lbg";
  }
  context.filters.push(`color=c=black:s=${width}x${height}:r=${context.fps}:d=${formatNumber(context.duration)}[lbg]`);
  return "lbg";
}

/** The camera's content zoom, pan and mirror, as a crop of the covered picture. */
export function createCameraContentFilter(content: CameraContentTransform, width: number, height: number): string {
  const scale = Math.max(1, content.scale / 100);
  const limit = ((scale - 1) / (2 * scale)) * 100;
  const panX = Math.min(limit, Math.max(-limit, content.x));
  const panY = Math.min(limit, Math.max(-limit, content.y));
  const filters: string[] = [];
  if (scale > 1.001 || panX !== 0 || panY !== 0) {
    const cropWidth = width / scale;
    const cropHeight = height / scale;
    // The preview moves the picture, then scales it: the window it shows is
    // centred against the move, or with it when the picture is mirrored.
    const centreX = width / 2 + (content.mirrored ? 1 : -1) * (panX / 100) * width / scale;
    const centreY = height / 2 - (panY / 100) * height / scale;
    filters.push(
      `crop=w=${formatNumber(cropWidth)}:h=${formatNumber(cropHeight)}:` +
      `x=${formatNumber(Math.min(width - cropWidth, Math.max(0, centreX - cropWidth / 2)))}:` +
      `y=${formatNumber(Math.min(height - cropHeight, Math.max(0, centreY - cropHeight / 2)))}`,
      `scale=${width}:${height}`
    );
  }
  if (content.mirrored) filters.push("hflip");
  return filters.length > 0 ? `${filters.join(",")},` : "";
}

/**
 * The camera for the whole trimmed timeline, as one RGBA layer of the given
 * size: its pieces in place, black between them (the overlay is only on while
 * the camera plays), shaped, bordered and faded.
 */
async function appendCameraLayer(context: Context, camera: TimelineCompositionCamera, options: {
  name: string;
  outer: [number, number];
  border: number;
  borderColor: string;
  shape: CameraShape;
  /** Outer corner radius in pixels, for a rounded camera. */
  radius: number;
  content: CameraContentTransform | null;
  opacity?: KeyframePoint[];
}): Promise<string> {
  const { filters, args, fps, duration } = context;
  const [outerWidth, outerHeight] = options.outer;
  const border = Math.min(options.border, Math.floor(Math.min(outerWidth, outerHeight) / 4));
  const pictureWidth = even(outerWidth - border * 2);
  const pictureHeight = even(outerHeight - border * 2);
  const name = options.name;
  const parts: string[] = [];
  let cursor = 0;
  const gap = (length: number) => {
    const label = `${name}g${parts.length}`;
    filters.push(`color=c=black:s=${pictureWidth}x${pictureHeight}:r=${fps}:d=${formatNumber(length)},format=rgba,setsar=1[${label}]`);
    parts.push(`[${label}]`);
  };
  for (const piece of camera.pieces) {
    if (piece.start > cursor + 0.001) gap(piece.start - cursor);
    const length = piece.end - Math.max(cursor, piece.start);
    if (length <= 0.001) continue;
    const sourceStart = piece.sourceStart + Math.max(0, cursor - piece.start);
    if (sourceStart > 0) args.push("-ss", formatNumber(sourceStart));
    args.push("-t", formatNumber(length + 0.5), "-i", camera.path);
    const input = context.nextInput();
    const label = `${name}p${parts.length}`;
    filters.push(
      `[${input}:v]setpts=PTS-STARTPTS,fps=${fps},` +
      `scale=${pictureWidth}:${pictureHeight}:force_original_aspect_ratio=increase,crop=${pictureWidth}:${pictureHeight},` +
      `${options.content ? createCameraContentFilter(options.content, pictureWidth, pictureHeight) : ""}` +
      `setsar=1,format=rgba,tpad=stop_mode=clone:stop_duration=${formatNumber(length)},trim=duration=${formatNumber(length)},setpts=PTS-STARTPTS[${label}]`
    );
    parts.push(`[${label}]`);
    cursor = Math.max(cursor, piece.end);
  }
  if (cursor < duration - 0.001) gap(duration - cursor);
  let layer = `${name}cat`;
  filters.push(parts.length === 1 ? `${parts[0]}null[${layer}]` : `${parts.join("")}concat=n=${parts.length}:v=1:a=0[${layer}]`);

  const innerRadius = options.shape === "circle"
    ? Math.floor(Math.min(pictureWidth, pictureHeight) / 2)
    : options.shape === "rounded" ? Math.max(0, options.radius - border) : 0;
  if (innerRadius > 0) {
    const mask = await writeStill(context, `${name}-mask`, pictureWidth, pictureHeight,
      rasterizeOverlayShape(pictureWidth, pictureHeight, "rounded", innerRadius));
    loopStill(context, `[${mask}:v]`, `${name}m`, "format=rgba,alphaextract,");
    filters.push(`[${layer}][${name}m]alphamerge[${name}a]`);
    layer = `${name}a`;
  }
  if (border > 0) {
    const outerRadius = options.shape === "circle"
      ? Math.floor(Math.min(outerWidth, outerHeight) / 2)
      : options.shape === "rounded" ? options.radius : 0;
    const ring = outerRadius > 0
      ? rasterizeOverlayShape(outerWidth, outerHeight, "rounded", outerRadius)
      : rasterizeOverlayShape(outerWidth, outerHeight, "square", 0);
    const [red, green, blue] = parseColor(options.borderColor);
    for (let offset = 0; offset < ring.length; offset += 4) {
      ring[offset] = red;
      ring[offset + 1] = green;
      ring[offset + 2] = blue;
    }
    const ringInput = await writeStill(context, `${name}-border`, outerWidth, outerHeight, ring);
    loopStill(context, `[${ringInput}:v]`, `${name}r`, "format=rgba,");
    filters.push(`[${name}r][${layer}]overlay=${border}:${border}:format=rgb:shortest=1,format=rgba[${name}b]`);
    layer = `${name}b`;
  }
  if (options.opacity && options.opacity.length > 0) {
    const opacity = createKeyframeExpression(options.opacity, "T");
    filters.push(`[${layer}]geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*clip(${opacity},0,1)'[${name}o]`);
    layer = `${name}o`;
  }
  return layer;
}

/** Whether `t` is inside any of the windows, merged where they touch. */
export function createWindowsExpression(windows: Array<[number, number]>): string {
  const merged: Array<[number, number]> = [];
  for (const [start, end] of [...windows].sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1] + 0.02) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged.map(([start, end]) => `between(t,${formatNumber(start)},${formatNumber(end)})`).join("+") || "0";
}

/**
 * Lays the screen (composed at its frame's size) on the background and adds
 * the camera when it sits on the stage. Returns the stage label.
 */
export async function appendStageFilters(
  filters: string[],
  args: string[],
  screenLabel: string,
  layout: TimelineCompositionLayout,
  width: number,
  height: number,
  fps: number,
  duration: number,
  directory: string,
  nextInput: () => number,
  /**
   * Zooms a picture the stage's size about a point that moves with the zoom;
   * `origin` maps the zoom's centre on the screen onto the stage.
   */
  zoom?: (input: string, output: string, origin: { x: (expression: string) => string; y: (expression: string) => string }) => void
): Promise<string> {
  const context: Context = { filters, args, fps, duration, directory, nextInput };
  const rect = getScreenRect(layout.screen, width, height);
  // The zoom's centre is a point on the screen; on the stage it is that point of the screen's box.
  const origin = {
    x: (expression: string) => `(${rect.x}+${rect.width}*(${expression})/100)*100/${width}`,
    y: (expression: string) => `(${rect.y}+${rect.height}*(${expression})/100)*100/${height}`
  };
  let stage = screenLabel;
  if (screenFillsStage(rect, width, height) && rect.width === width && rect.height === height) {
    if (zoom) {
      zoom(screenLabel, "lzoom", origin);
      stage = "lzoom";
    }
  } else {
    const background = await appendBackground(context, layout.background, width, height);
    let screen = screenLabel;
    if (rect.radius > 0) {
      const mask = await writeStill(context, "layout-screen-mask", rect.width, rect.height,
        rasterizeOverlayShape(rect.width, rect.height, "rounded", rect.radius));
      loopStill(context, `[${mask}:v]`, "lsm", "format=rgba,alphaextract,");
      filters.push(`[${screenLabel}]format=rgba[lsr]`, "[lsr][lsm]alphamerge[lsa]");
      screen = "lsa";
    }
    if (zoom) {
      // The preview enlarges the framed screen itself, over the background:
      // lay it on a clear stage, zoom that, then put it on the background.
      filters.push(
        `color=c=black@0:s=${width}x${height}:r=${fps}:d=${formatNumber(duration)},format=rgba[lzclear]`,
        `[lzclear][${screen}]overlay=${rect.x}:${rect.y}:format=rgb:shortest=1,format=rgba[lzplaced]`
      );
      zoom("lzplaced", "lzoomed", origin);
      filters.push(`[${background}][lzoomed]overlay=0:0:shortest=1:format=auto,format=yuv420p[lstage]`);
    } else {
      filters.push(`[${background}][${screen}]overlay=${rect.x}:${rect.y}:shortest=1:format=auto,format=yuv420p[lstage]`);
    }
    stage = "lstage";
  }
  const camera = layout.camera;
  if (camera && camera.placement.on === "stage" && camera.pieces.length > 0) {
    stage = await appendStageCamera(context, stage, camera, camera.placement, width, height);
  }
  return stage;
}

async function appendStageCamera(
  context: Context,
  stage: string,
  camera: TimelineCompositionCamera,
  placement: CameraStagePlacement,
  width: number,
  height: number
): Promise<string> {
  const { box, motion } = placement;
  const baseWidth = width * box.width / 100;
  const baseHeight = height * box.height / 100;
  // A camera that keyframes make bigger is built at its largest and scaled down.
  const scaleValues = motion?.scale?.map((point) => point.value) ?? [];
  const largest = scaleValues.length > 0 ? Math.max(1, ...scaleValues) * 1.12 : 1;
  const growth = Math.max(1, Math.min(largest, 100 / Math.max(1, box.width)));
  const outer: [number, number] = [even(baseWidth * growth), even(baseHeight * growth)];
  const border = placement.border ? Math.max(1, Math.round(previewPixels(placement.border.width, width) * growth)) : 0;
  let layer = await appendCameraLayer(context, camera, {
    name: "lcam",
    outer,
    border,
    borderColor: placement.border?.color ?? "#ffffff",
    shape: placement.shape,
    radius: Math.round(previewPixels(cameraRoundedRadius, width) * growth),
    content: camera.content,
    opacity: motion?.opacity
  });
  if (motion?.scale && motion.scale.length > 0) {
    // The preview keeps the camera between 4 % and 100 % of the frame width.
    const size = `clip(${formatNumber(box.width)}*(${createKeyframeExpression(motion.scale)}),4,100)`;
    const factor = `(${size}/${formatNumber(box.width * growth)})`;
    context.filters.push(
      `[${layer}]scale=w='trunc(${outer[0]}*${factor}/2)*2':h='trunc(${outer[1]}*${factor}/2)*2':eval=frame,` +
      `pad=${outer[0]}:${outer[1]}:'(ow-iw)/2':'(oh-ih)/2':color=black@0:eval=frame[lcams]`
    );
    layer = "lcams";
  }
  const centreX = motion?.x?.length
    ? `${width}*(${createKeyframeExpression(motion.x)})/100`
    : formatNumber(width * (box.x + box.width / 2) / 100);
  const centreY = motion?.y?.length
    ? `${height}*(${createKeyframeExpression(motion.y)})/100`
    : formatNumber(height * (box.y + box.height / 2) / 100);
  const x = motion?.x?.length ? `'${centreX}-${outer[0] / 2}'` : String(Math.round(Number(centreX) - outer[0] / 2));
  const y = motion?.y?.length ? `'${centreY}-${outer[1] / 2}'` : String(Math.round(Number(centreY) - outer[1] / 2));
  const windows = camera.pieces.map((piece): [number, number] => [piece.start, piece.end]);
  context.filters.push(
    `[${stage}][${layer}]overlay=x=${x}:y=${y}:enable='${createWindowsExpression(windows)}':eof_action=pass:format=auto,format=yuv420p[lcamstage]`
  );
  return "lcamstage";
}

/**
 * The camera for a band or bubble of the finished frame, on the trimmed
 * timeline's clock. The caller speeds it up with the picture and places it
 * with {@link getFrameCameraPosition}.
 */
export async function appendFrameCameraLayer(
  filters: string[],
  args: string[],
  camera: TimelineCompositionCamera,
  frame: [number, number],
  fps: number,
  duration: number,
  directory: string,
  nextInput: () => number
): Promise<string | null> {
  if (camera.placement.on !== "frame" || camera.pieces.length === 0) return null;
  const context: Context = { filters, args, fps, duration, directory, nextInput };
  const band = camera.placement.region === "band";
  const size = getFrameCameraSize(camera.placement.region, frame);
  return appendCameraLayer(context, camera, {
    name: "fcam",
    outer: size,
    border: band ? 0 : Math.max(2, Math.round(frame[0] * frameBubble.ring)),
    borderColor: "#ffffff",
    shape: band ? "square" : "circle",
    radius: 0,
    // The frame paints the camera as recorded, like the preview.
    content: null
  });
}

export function getFrameCameraSize(region: "band" | "bubble", frame: [number, number]): [number, number] {
  if (region === "band") return [even(frame[0]), even(frame[1] * frameBandHeight)];
  const side = even(frame[0] * frameBubble.width);
  return [side, side];
}

export function getFrameCameraPosition(region: "band" | "bubble", frame: [number, number]): { x: number; y: number } {
  if (region === "band") return { x: 0, y: 0 };
  const [side] = getFrameCameraSize(region, frame);
  return {
    x: Math.round(frame[0] * (1 - frameBubble.right) - side),
    y: Math.round(frame[1] * (1 - frameBubble.bottom) - side)
  };
}
