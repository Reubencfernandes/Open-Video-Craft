/**
 * The built-in composition backgrounds. The preview (renderer/editor/
 * backgrounds.ts) and the export both draw from this list: a picture with an
 * optional dark wash from the top-left corner, or a plain gradient.
 */
import type { BackgroundStyle } from "./types";

export type BackgroundLook =
  | { kind: "image"; file: string; shade: [number, number] | null }
  | { kind: "gradient"; angle: number; colors: string[] };

/** The wash over scenes and over a custom picture: black, 8 % in the top-left to this in the bottom-right. */
const sceneShade: [number, number] = [0.08, 0.34];
const styleShade: [number, number] = [0.08, 0.2];

export const backgroundLooks: Record<Exclude<BackgroundStyle, "custom">, BackgroundLook> = {
  "real-world-1": { kind: "image", file: "scene-skyline.jpg", shade: sceneShade },
  "real-world-2": { kind: "image", file: "scene-cityscape.jpg", shade: sceneShade },
  "real-world-3": { kind: "image", file: "scene-coast.jpg", shade: sceneShade },
  "real-world-4": { kind: "image", file: "style-florals.jpg", shade: styleShade },
  "real-world-5": { kind: "image", file: "style-chrome.jpg", shade: styleShade },
  "real-world-6": { kind: "image", file: "style-marble.jpg", shade: styleShade },
  "gradient-1": { kind: "image", file: "gradient-dawn.jpg", shade: null },
  "gradient-2": { kind: "image", file: "gradient-silver.jpg", shade: null },
  "gradient-3": { kind: "image", file: "gradient-ultraviolet.jpg", shade: null },
  "animated-1": { kind: "gradient", angle: 120, colors: ["#22d3ee", "#6d28d9", "#db2777"] },
  "animated-2": { kind: "gradient", angle: 120, colors: ["#f59e0b", "#ef4444", "#7c3aed"] },
  "animated-3": { kind: "gradient", angle: 120, colors: ["#0ea5e9", "#14b8a6", "#1e3a8a"] }
};

export const customBackgroundShade: [number, number] = sceneShade;

/** A CSS linear-gradient for a gradient look, or the wash over a picture. */
export function getGradientCss(angle: number, colors: string[]): string {
  return `linear-gradient(${angle}deg, ${colors.join(", ")})`;
}

export function getShadeCss(shade: [number, number]): string {
  return getGradientCss(135, [`rgb(0 0 0 / ${shade[0]})`, `rgb(0 0 0 / ${shade[1]})`]);
}
