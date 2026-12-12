/**
 * Colour and looks: five sliders, looks that are presets of them, and an
 * optional .cube LUT, for the whole video or one clip. The same maths runs in
 * the preview (a WebGL shader) and the export (FFmpeg lutrgb, then
 * colorchannelmixer, then lut3d, then vignette), so they match.
 */
import type { ColorLut, ColorSettings } from "./types";

export type ColorLookId = "none" | "clean" | "warm" | "cool" | "mono" | "punchy";

export const neutralColor: ColorSettings = { brightness: 0, contrast: 0, saturation: 0, temperature: 0, vignette: 0, lut: null };

export const colorLooks: ReadonlyArray<{ id: ColorLookId; label: string; settings: ColorSettings }> = [
  { id: "none", label: "None", settings: neutralColor },
  { id: "clean", label: "Clean", settings: { ...neutralColor, brightness: 4, contrast: 10, saturation: 8 } },
  { id: "warm", label: "Warm", settings: { ...neutralColor, brightness: 2, contrast: 6, saturation: 10, temperature: 35, vignette: 15 } },
  { id: "cool", label: "Cool", settings: { ...neutralColor, contrast: 8, saturation: -5, temperature: -35, vignette: 15 } },
  { id: "mono", label: "Mono", settings: { ...neutralColor, contrast: 18, saturation: -100, vignette: 20 } },
  { id: "punchy", label: "Punchy", settings: { ...neutralColor, brightness: 2, contrast: 24, saturation: 35, vignette: 25 } }
];

const sliders = ["brightness", "contrast", "saturation", "temperature", "vignette"] as const;
export type ColorSlider = typeof sliders[number];
export const colorSliders: readonly ColorSlider[] = sliders;

export function isNeutralColor(settings: ColorSettings | null | undefined): boolean {
  return !settings || (sliders.every((key) => settings[key] === 0) && !settings.lut);
}

/** The look these settings match exactly (LUT aside), or null when adjusted by hand. */
export function getColorLookId(settings: ColorSettings | null | undefined): ColorLookId | null {
  const value = settings ?? neutralColor;
  return colorLooks.find((look) => sliders.every((key) => look.settings[key] === value[key]))?.id ?? null;
}

export function isColorSettings(value: unknown): value is ColorSettings {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  const inRange = (key: ColorSlider, min: number) =>
    typeof item[key] === "number" && Number.isFinite(item[key]) && (item[key] as number) >= min && (item[key] as number) <= 100;
  return inRange("brightness", -100) && inRange("contrast", -100) && inRange("saturation", -100) &&
    inRange("temperature", -100) && inRange("vignette", 0) &&
    (item.lut === undefined || item.lut === null || (typeof item.lut === "string" && item.lut.length > 0 && item.lut.length <= 128));
}

export function isColorLut(value: unknown): value is ColorLut {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === "string" && item.id.length > 0 && item.id.length <= 128 &&
    typeof item.name === "string" && item.name.length <= 200 &&
    typeof item.relativePath === "string" && item.relativePath.length > 0 &&
    typeof item.size === "number" && Number.isInteger(item.size) && item.size >= 2 && item.size <= 65;
}

/** A clip's own colour wins over the whole video's. */
export function getEffectiveColor(
  wholeVideo: ColorSettings | null | undefined,
  segment: { color?: ColorSettings } | null | undefined
): ColorSettings | null {
  const settings = segment?.color ?? wholeVideo ?? null;
  return isNeutralColor(settings) ? null : settings;
}

/** Rec. 709 luma weights. */
const luma = [0.2126, 0.7152, 0.0722] as const;

export interface ColorStages {
  /** Stage 1, per channel: clamp(x × gain + offset), in 0–1. */
  gain: number;
  offset: number;
  /** Stage 2: clamp(matrix · rgb); rows are the output channels. */
  matrix: number[];
  /** Stage 4: FFmpeg vignette angle; 0 is off. */
  vignetteAngle: number;
}

export function getColorStages(settings: ColorSettings): ColorStages {
  const k = 1 + settings.contrast / 100;
  const offset = 0.5 * (1 - k) + settings.brightness / 100 * 0.3;
  const saturation = 1 + settings.saturation / 100;
  const warm = settings.temperature / 100;
  const gains = [1 + 0.2 * warm, 1 + 0.03 * warm, 1 - 0.2 * warm];
  const matrix: number[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      const mix = (row === column ? saturation : 0) + (1 - saturation) * luma[column];
      matrix.push(gains[row] * mix);
    }
  }
  return { gain: k, offset, matrix, vignetteAngle: settings.vignette / 100 * Math.PI / 4 };
}

/** FFmpeg's vignette darkening at a distance from the centre (0 = centre, 1 = corner). */
export function getVignetteFactor(distance: number, angle: number): number {
  if (angle <= 0) return 1;
  if (distance > 1) return 0;
  const c = Math.cos(angle * distance);
  return c * c * c * c;
}

/** Runs one 0–1 RGB colour through the stages, without the LUT and vignette. */
export function applyColorStages(stages: ColorStages, rgb: readonly [number, number, number]): [number, number, number] {
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const first = rgb.map((value) => clamp(value * stages.gain + stages.offset));
  return [0, 1, 2].map((row) => clamp(
    stages.matrix[row * 3] * first[0] + stages.matrix[row * 3 + 1] * first[1] + stages.matrix[row * 3 + 2] * first[2]
  )) as [number, number, number];
}

/**
 * Auto fix for a dark or blue-tinted camera, from the frame's average colour
 * (0–1): brightness and white balance only.
 */
export function getAutoFix(average: { r: number; g: number; b: number }): Pick<ColorSettings, "brightness" | "temperature"> {
  const level = luma[0] * average.r + luma[1] * average.g + luma[2] * average.b;
  const brightness = level < 0.4 || level > 0.62 ? (0.46 - level) / 0.3 * 100 : 0;
  const total = average.r + average.b;
  const temperature = total > 0.02 ? (average.b - average.r) / (0.2 * total) * 100 : 0;
  const round = (value: number, limit: number) => Math.round(Math.min(limit, Math.max(-limit, value)));
  return { brightness: round(brightness, 40), temperature: round(Math.abs(temperature) < 8 ? 0 : temperature, 60) };
}

export interface CubeLut {
  title: string | null;
  size: number;
  /** r, g, b per entry; red changes fastest, then green, then blue. */
  data: Float32Array;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
}

/** Parses an Adobe/Resolve .cube 3D LUT. */
export function parseCubeLut(text: string): CubeLut {
  let size = 0;
  let title: string | null = null;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [keyword, ...rest] = line.split(/\s+/);
    if (keyword === "TITLE") title = line.slice(5).trim().replace(/^"|"$/g, "");
    else if (keyword === "LUT_3D_SIZE") size = Number(rest[0]);
    else if (keyword === "LUT_1D_SIZE") throw new Error("Only 3D LUTs are supported; this .cube file is a 1D LUT.");
    else if (keyword === "DOMAIN_MIN") domainMin = rest.slice(0, 3).map(Number) as [number, number, number];
    else if (keyword === "DOMAIN_MAX") domainMax = rest.slice(0, 3).map(Number) as [number, number, number];
    else if (/^[-+\d.]/.test(keyword)) {
      const triple = [keyword, ...rest].slice(0, 3).map(Number);
      if (triple.length !== 3 || triple.some((value) => !Number.isFinite(value))) throw new Error("This .cube file has a line that isn't three numbers.");
      values.push(...triple);
    }
  }
  if (!Number.isInteger(size) || size < 2 || size > 65) throw new Error("This .cube file has no LUT_3D_SIZE between 2 and 65.");
  if (values.length !== size * size * size * 3) throw new Error(`This .cube file should have ${size ** 3} colours but has ${values.length / 3}.`);
  if ([...domainMin, ...domainMax].some((value) => !Number.isFinite(value)) || domainMin.some((value, index) => value >= domainMax[index])) {
    throw new Error("This .cube file has an invalid DOMAIN_MIN / DOMAIN_MAX.");
  }
  return { title, size, data: Float32Array.from(values), domainMin, domainMax };
}
