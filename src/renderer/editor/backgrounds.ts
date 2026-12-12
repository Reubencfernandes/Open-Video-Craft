/**
 * Background style catalog for the Style tool, built from the shared list
 * (shared/editor-domain/backgrounds.ts) that the export also uses.
 */
import type { BackgroundStyle } from "./types";
import {
  backgroundLooks,
  customBackgroundShade,
  getGradientCss,
  getShadeCss
} from "../../shared/editor-domain/backgrounds";
import sceneSkyline from "../assets/backgrounds/scene-skyline.jpg";
import sceneCityscape from "../assets/backgrounds/scene-cityscape.jpg";
import sceneCoast from "../assets/backgrounds/scene-coast.jpg";
import styleFlorals from "../assets/backgrounds/style-florals.jpg";
import styleChrome from "../assets/backgrounds/style-chrome.jpg";
import styleMarble from "../assets/backgrounds/style-marble.jpg";
import gradientDawn from "../assets/backgrounds/gradient-dawn.jpg";
import gradientSilver from "../assets/backgrounds/gradient-silver.jpg";
import gradientUltraviolet from "../assets/backgrounds/gradient-ultraviolet.jpg";

const fileUrls: Record<string, string> = {
  "scene-skyline.jpg": sceneSkyline,
  "scene-cityscape.jpg": sceneCityscape,
  "scene-coast.jpg": sceneCoast,
  "style-florals.jpg": styleFlorals,
  "style-chrome.jpg": styleChrome,
  "style-marble.jpg": styleMarble,
  "gradient-dawn.jpg": gradientDawn,
  "gradient-silver.jpg": gradientSilver,
  "gradient-ultraviolet.jpg": gradientUltraviolet
};

/** A picture with its wash on top, as a CSS background-image value. */
export function getPictureBackgroundCss(url: string, shade: [number, number] | null): string {
  return shade ? `${getShadeCss(shade)}, url("${url}")` : `url("${url}")`;
}

export function getCustomBackgroundCss(url: string): string {
  return getPictureBackgroundCss(url, customBackgroundShade);
}

// Single source of truth for the built-in composition backgrounds. The Style
// panel swatches and the preview frame both render from this map, so the
// thumbnail always shows exactly what gets applied.
export const previewBackgrounds = Object.fromEntries([
  ...Object.entries(backgroundLooks).map(([style, look]) => [
    style,
    look.kind === "image" ? getPictureBackgroundCss(fileUrls[look.file], look.shade) : getGradientCss(look.angle, look.colors)
  ]),
  ["custom", ""]
]) as Record<BackgroundStyle, string>;
