/**
 * The brand kit: a logo, colour, font, intro and outro clips and lower-third
 * text, saved once in app settings and added to any project.
 */
import type { BrandKitPart, TextFontFamily, WatermarkCorner } from "./editor-domain";

export type { BrandKitPart };
export type BrandKitFileKind = "logo" | "intro" | "outro";

export const brandKitParts: readonly BrandKitPart[] = ["watermark", "intro", "outro", "lower_third"];

export interface BrandKitFile {
  /** The name the file had when it was chosen. */
  fileName: string;
  /** The copy kept in the app's brand-kit folder. */
  storedName: string;
  width: number | null;
  height: number | null;
  /** Seconds, for intro and outro clips. */
  duration: number | null;
}

export interface BrandKitWatermark {
  corner: WatermarkCorner;
  /** Percent, 10–100. */
  opacity: number;
  /** Percent of the video width, 4–40. */
  size: number;
}

export interface BrandKit {
  schemaVersion: 1;
  name: string;
  color: string;
  font: TextFontFamily;
  logo: BrandKitFile | null;
  intro: BrandKitFile | null;
  outro: BrandKitFile | null;
  lowerThird: { name: string; role: string };
  watermark: BrandKitWatermark;
  /** New projects start with the watermark and lower third. */
  useForNewProjects: boolean;
}

/** What the renderer gets: the kit plus a small preview of the logo. */
export interface BrandKitView extends BrandKit {
  logoUrl: string | null;
}

export interface BrandKitPatch {
  name?: string;
  color?: string;
  font?: TextFontFamily;
  lowerThird?: Partial<BrandKit["lowerThird"]>;
  watermark?: Partial<BrandKitWatermark>;
  useForNewProjects?: boolean;
}

export const brandColorChoices: ReadonlyArray<{ label: string; value: string }> = [
  { label: "Blue", value: "#2563eb" },
  { label: "Green", value: "#16a34a" },
  { label: "Amber", value: "#f59e0b" },
  { label: "Purple", value: "#a855f7" },
  { label: "Ink", value: "#0f172a" }
];

export const brandFontLabels: Record<TextFontFamily, string> = {
  sans: "Inter",
  rounded: "Rounded",
  serif: "Serif",
  mono: "Mono"
};

const corners: readonly WatermarkCorner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];
const fonts: readonly TextFontFamily[] = ["sans", "rounded", "serif", "mono"];
const hexColor = /^#[0-9a-f]{6}$/i;

export function createDefaultBrandKit(): BrandKit {
  return {
    schemaVersion: 1,
    name: "",
    color: "#2563eb",
    font: "sans",
    logo: null,
    intro: null,
    outro: null,
    lowerThird: { name: "", role: "" },
    watermark: { corner: "bottom-right", opacity: 70, size: 12 },
    useForNewProjects: false
  };
}

/** Reads a saved kit, keeping every valid field and defaulting the rest. */
export function normalizeBrandKit(value: unknown): BrandKit {
  const kit = createDefaultBrandKit();
  if (!isRecord(value)) return kit;
  if (typeof value.name === "string") kit.name = value.name.slice(0, 80);
  if (typeof value.color === "string" && hexColor.test(value.color)) kit.color = value.color.toLowerCase();
  if (fonts.includes(value.font as TextFontFamily)) kit.font = value.font as TextFontFamily;
  kit.logo = normalizeFile(value.logo);
  kit.intro = normalizeFile(value.intro);
  kit.outro = normalizeFile(value.outro);
  if (isRecord(value.lowerThird)) {
    if (typeof value.lowerThird.name === "string") kit.lowerThird.name = value.lowerThird.name.slice(0, 80);
    if (typeof value.lowerThird.role === "string") kit.lowerThird.role = value.lowerThird.role.slice(0, 120);
  }
  if (isRecord(value.watermark)) {
    const { corner, opacity, size } = value.watermark;
    if (corners.includes(corner as WatermarkCorner)) kit.watermark.corner = corner as WatermarkCorner;
    if (isFiniteNumber(opacity)) kit.watermark.opacity = clamp(Math.round(opacity), 10, 100);
    if (isFiniteNumber(size)) kit.watermark.size = clamp(Math.round(size), 4, 40);
  }
  kit.useForNewProjects = value.useForNewProjects === true;
  return kit;
}

/** Applies a change from the renderer; anything malformed is an error. */
export function applyBrandKitPatch(kit: BrandKit, patch: unknown): BrandKit {
  if (!isRecord(patch)) throw new Error("Brand kit changes must be an object.");
  const next: BrandKit = { ...kit, lowerThird: { ...kit.lowerThird }, watermark: { ...kit.watermark } };
  if (patch.name !== undefined) {
    if (typeof patch.name !== "string" || patch.name.length > 80) throw new Error("Brand name must be text up to 80 characters.");
    next.name = patch.name;
  }
  if (patch.color !== undefined) {
    if (typeof patch.color !== "string" || !hexColor.test(patch.color)) throw new Error("Brand colour must be a hex colour like #2563eb.");
    next.color = patch.color.toLowerCase();
  }
  if (patch.font !== undefined) {
    if (!fonts.includes(patch.font as TextFontFamily)) throw new Error("Unknown brand font.");
    next.font = patch.font as TextFontFamily;
  }
  if (patch.lowerThird !== undefined) {
    if (!isRecord(patch.lowerThird)) throw new Error("Lower third must be an object.");
    const { name, role } = patch.lowerThird;
    if (name !== undefined) {
      if (typeof name !== "string" || name.length > 80) throw new Error("Lower-third name must be text up to 80 characters.");
      next.lowerThird.name = name;
    }
    if (role !== undefined) {
      if (typeof role !== "string" || role.length > 120) throw new Error("Lower-third role must be text up to 120 characters.");
      next.lowerThird.role = role;
    }
  }
  if (patch.watermark !== undefined) {
    if (!isRecord(patch.watermark)) throw new Error("Watermark must be an object.");
    const { corner, opacity, size } = patch.watermark;
    if (corner !== undefined) {
      if (!corners.includes(corner as WatermarkCorner)) throw new Error("Unknown watermark corner.");
      next.watermark.corner = corner as WatermarkCorner;
    }
    if (opacity !== undefined) {
      if (!isFiniteNumber(opacity) || opacity < 10 || opacity > 100) throw new Error("Watermark opacity must be 10–100.");
      next.watermark.opacity = Math.round(opacity);
    }
    if (size !== undefined) {
      if (!isFiniteNumber(size) || size < 4 || size > 40) throw new Error("Watermark size must be 4–40.");
      next.watermark.size = Math.round(size);
    }
  }
  if (patch.useForNewProjects !== undefined) {
    if (typeof patch.useForNewProjects !== "boolean") throw new Error("useForNewProjects must be true or false.");
    next.useForNewProjects = patch.useForNewProjects;
  }
  return next;
}

/** True when the kit has what that part needs. */
export function brandKitHasPart(kit: BrandKit, part: BrandKitPart): boolean {
  if (part === "watermark") return kit.logo !== null;
  if (part === "intro") return kit.intro !== null;
  if (part === "outro") return kit.outro !== null;
  return kit.lowerThird.name.trim().length > 0;
}

function normalizeFile(value: unknown): BrandKitFile | null {
  if (!isRecord(value)) return null;
  if (typeof value.fileName !== "string" || typeof value.storedName !== "string") return null;
  // Stored names are generated by the store; never follow a path out of its folder.
  if (!/^[a-z]+-[0-9a-f-]{36}\.[a-z0-9]{2,5}$/i.test(value.storedName)) return null;
  return {
    fileName: value.fileName.slice(0, 260),
    storedName: value.storedName,
    width: isFiniteNumber(value.width) ? value.width : null,
    height: isFiniteNumber(value.height) ? value.height : null,
    duration: isFiniteNumber(value.duration) ? value.duration : null
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
