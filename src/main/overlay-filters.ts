/**
 * Clips on Video 2 and above in the export: each is scaled into its box,
 * given its shape (a mask) and border, and overlaid on the picture for its
 * time, highest track last so it lands in front. The preview draws the same
 * boxes (renderer/editor/OverlayClipLayer.tsx).
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { clipEntranceSeconds, getSlideStartX } from "../shared/editor-domain/tracks";
import type { ClipPlacement } from "../shared/editor-domain/types";
import { encodePng } from "./shape-raster";

export interface TimelineCompositionOverlay {
  path: string;
  kind: "video" | "image";
  /** Output clock, after trim and speed. */
  start: number;
  end: number;
  sourceStart: number;
  placement: ClipPlacement;
  /** Width / height of the picture; needed to fit a "contain" clip. */
  sourceAspect: number | null;
}

/** The corner radius of a rounded clip and the border width, in percent of the frame height. */
export const overlayRoundedRadius = 3;
export const overlayBorderWidth = 0.5;

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

function formatNumber(value: number): string {
  return String(Math.round(value * 10000) / 10000);
}

/** The picture's size inside its box: the box itself, or fitted to the picture's shape. */
export function getOverlayPictureSize(
  placement: ClipPlacement,
  sourceAspect: number | null,
  width: number,
  height: number
): { box: [number, number]; picture: [number, number] } {
  const box: [number, number] = [even(width * placement.width / 100), even(height * placement.height / 100)];
  if (placement.fit === "cover" || !sourceAspect || !Number.isFinite(sourceAspect)) return { box, picture: box };
  const boxAspect = box[0] / box[1];
  const picture: [number, number] = sourceAspect > boxAspect
    ? [box[0], even(box[0] / sourceAspect)]
    : [even(box[1] * sourceAspect), box[1]];
  return { box, picture };
}

/**
 * A white shape with soft edges: alpha is the shape, so it serves as a clip's
 * mask (through alphaextract) and, a little larger, as its border.
 */
export function rasterizeOverlayShape(width: number, height: number, shape: ClipPlacement["shape"], radius: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      let coverage = 1;
      if (shape === "circle") {
        const rx = width / 2;
        const ry = height / 2;
        const distance = Math.hypot((px - rx) / rx, (py - ry) / ry);
        coverage = Math.min(1, Math.max(0, (1 - distance) * Math.min(rx, ry) + 0.5));
      } else if (shape === "rounded" && radius > 0) {
        const dx = Math.max(0, Math.abs(px - width / 2) - (width / 2 - radius));
        const dy = Math.max(0, Math.abs(py - height / 2) - (height / 2 - radius));
        if (dx > 0 && dy > 0) coverage = Math.min(1, Math.max(0, radius - Math.hypot(dx, dy) + 0.5));
      }
      const offset = (y * width + x) * 4;
      rgba[offset] = 255;
      rgba[offset + 1] = 255;
      rgba[offset + 2] = 255;
      rgba[offset + 3] = Math.round(coverage * 255);
    }
  }
  return rgba;
}

export async function appendOverlayFilters(
  filters: string[],
  args: string[],
  inputLabel: string,
  overlays: TimelineCompositionOverlay[],
  width: number,
  height: number,
  fps: number,
  directory: string,
  nextInput: () => number
): Promise<string> {
  let label = inputLabel;
  for (const [index, overlay] of overlays.entries()) {
    const duration = Math.max(0.05, overlay.end - overlay.start);
    const { placement } = overlay;
    const { box, picture } = getOverlayPictureSize(placement, overlay.sourceAspect, width, height);
    const [pictureWidth, pictureHeight] = picture;
    const radius = Math.min(Math.round(height * overlayRoundedRadius / 100), Math.floor(Math.min(pictureWidth, pictureHeight) / 2));
    const border = placement.border ? Math.max(2, Math.round(height * overlayBorderWidth / 100)) : 0;
    const looped = (file: string) => {
      args.push("-loop", "1", "-framerate", String(fps), "-t", formatNumber(duration), "-i", file);
      return nextInput();
    };

    if (overlay.kind === "image") {
      args.push("-loop", "1", "-framerate", String(fps), "-t", formatNumber(duration), "-i", overlay.path);
    } else {
      if (overlay.sourceStart > 0) args.push("-ss", formatNumber(overlay.sourceStart));
      args.push("-t", formatNumber(duration), "-i", overlay.path);
    }
    const clipInput = nextInput();
    const name = `ov${index}`;
    filters.push(
      `[${clipInput}:v]fps=${fps},scale=${pictureWidth}:${pictureHeight}:force_original_aspect_ratio=increase,` +
      `crop=${pictureWidth}:${pictureHeight},setsar=1,format=rgba[${name}c]`
    );
    let clip = `${name}c`;
    if (placement.shape !== "square") {
      const maskFile = path.join(directory, `overlay-${index}-mask.png`);
      await fs.writeFile(maskFile, encodePng(pictureWidth, pictureHeight, rasterizeOverlayShape(pictureWidth, pictureHeight, placement.shape, radius)));
      const maskInput = looped(maskFile);
      filters.push(`[${maskInput}:v]format=rgba,alphaextract[${name}m]`, `[${clip}][${name}m]alphamerge[${name}a]`);
      clip = `${name}a`;
    }
    if (border > 0) {
      const outerWidth = pictureWidth + border * 2;
      const outerHeight = pictureHeight + border * 2;
      const borderFile = path.join(directory, `overlay-${index}-border.png`);
      await fs.writeFile(borderFile, encodePng(outerWidth, outerHeight, rasterizeOverlayShape(outerWidth, outerHeight, placement.shape, radius + border)));
      const borderInput = looped(borderFile);
      filters.push(`[${borderInput}:v]format=rgba[${name}b]`, `[${name}b][${clip}]overlay=${border}:${border}:format=rgb:shortest=1,format=rgba[${name}f]`);
      clip = `${name}f`;
    }
    const layerWidth = pictureWidth + border * 2;
    const layerHeight = pictureHeight + border * 2;
    const start = formatNumber(overlay.start);
    const progress = `clip((t-${start})/${clipEntranceSeconds},0,1)`;
    const easeOut = `(1-pow(1-${progress},2))`;
    let timed = `[${clip}]setpts=PTS-STARTPTS+${start}/TB`;
    if (placement.entrance === "grow") {
      // Grows from 60 % inside a fixed-size layer, so the overlay never changes size.
      const scale = `(0.6+0.4*${easeOut})`;
      timed += `,scale=w='trunc(${layerWidth}*${scale}/2)*2':h='trunc(${layerHeight}*${scale}/2)*2':eval=frame` +
        `,pad=${layerWidth}:${layerHeight}:'(ow-iw)/2':'(oh-ih)/2':color=black@0:eval=frame`;
    }
    filters.push(`${timed}[${name}t]`);
    // The box's top-left corner, with the picture centred in it.
    const left = width * placement.x / 100 - box[0] / 2 + (box[0] - pictureWidth) / 2 - border;
    const top = height * placement.y / 100 - box[1] / 2 + (box[1] - pictureHeight) / 2 - border;
    const x = placement.entrance === "slide"
      ? `'${formatNumber(width * getSlideStartX(placement) / 100 - layerWidth / 2)}+(${formatNumber(left - (width * getSlideStartX(placement) / 100 - layerWidth / 2))})*${easeOut}'`
      : formatNumber(Math.round(left));
    const output = `${name}o`;
    filters.push(
      `[${label}][${name}t]overlay=x=${x}:y=${formatNumber(Math.round(top))}:` +
      `enable='between(t,${start},${formatNumber(overlay.end)})':eof_action=pass[${output}]`
    );
    label = output;
  }
  return label;
}
