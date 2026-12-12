/**
 * Draws the click effect (a ripple or a ring) as a short PNG sequence for the
 * export: one set of frames shared by every click, overlaid at each click.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { clickEffectSeconds } from "../shared/editor-domain";
import { encodePng } from "./shape-raster";

export type ClickStyle = { effect: "ripple" | "ring"; color: string };

/** The effect's radius at full size, from the frame height (about 38 px at 1080p). */
export function getClickRadius(frameHeight: number): number {
  return Math.max(8, Math.round(frameHeight * 0.035));
}

/**
 * One frame of the effect at `progress` (0–1), in a square `size` pixels wide
 * centred on the click. A ripple is a soft disc that grows and fades with a
 * ring at its edge; a ring is just the growing, fading ring.
 */
export function rasterizeClick(style: ClickStyle, radius: number, progress: number): { size: number; rgba: Uint8Array } {
  const size = Math.ceil(radius * 2.8) | 1;
  const center = size / 2;
  const [red, green, blue] = hexToRgb(style.color);
  const eased = 1 - (1 - progress) * (1 - progress);
  const ringRadius = radius * (style.effect === "ripple" ? 0.35 + 0.85 * eased : 0.55 + 0.6 * eased);
  const ringWidth = Math.max(2, radius * 0.13);
  const fade = 1 - progress;
  const rgba = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const distance = Math.hypot(column + 0.5 - center, row + 0.5 - center);
      const ring = clamp01(ringWidth / 2 - Math.abs(distance - ringRadius) + 0.5) * 0.95;
      const disc = style.effect === "ripple" ? clamp01(ringRadius - distance + 0.5) * 0.35 : 0;
      const alpha = Math.max(ring, disc) * fade;
      if (alpha <= 0) continue;
      const offset = (row * size + column) * 4;
      rgba[offset] = red;
      rgba[offset + 1] = green;
      rgba[offset + 2] = blue;
      rgba[offset + 3] = Math.round(alpha * 255);
    }
  }
  return { size, rgba };
}

/** Writes the effect's frames; returns the FFmpeg input for them and their size. */
export async function writeClickFrames(
  style: ClickStyle,
  frameHeight: number,
  fps: number,
  directory: string
): Promise<{ input: string[]; size: number; frames: number }> {
  const radius = getClickRadius(frameHeight);
  const frames = Math.max(2, Math.round(clickEffectSeconds * fps));
  let size = 0;
  for (let index = 0; index < frames; index += 1) {
    const image = rasterizeClick(style, radius, index / (frames - 1));
    size = image.size;
    await fs.writeFile(path.join(directory, `click-${String(index).padStart(3, "0")}.png`), encodePng(image.size, image.size, image.rgba));
  }
  return {
    input: ["-framerate", String(fps), "-start_number", "0", "-i", path.join(directory, "click-%03d.png")],
    size,
    frames
  };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function hexToRgb(color: string): [number, number, number] {
  const value = /^#[0-9a-f]{6}$/i.test(color) ? color.slice(1) : "3b82f6";
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}
