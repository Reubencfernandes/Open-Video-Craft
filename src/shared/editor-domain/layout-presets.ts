/**
 * Camera placement implied by each layout preset. Shared by the editor UI and
 * AI/MCP edits so choosing a preset produces the same look everywhere.
 */
import type {
  CameraBorderStyle,
  CameraFrame,
  CameraPosition,
  CameraShape,
  LayoutMode,
  ScreenAspectRatio,
  ScreenPositionState,
  VideoCornerStyle
} from "./types";

/** A box in percent of the 16:9 frame: top-left corner and size. */
export type PercentFrame = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** The composition is always 16:9, so a square camera is taller in percent. */
const compositionFrameAspect = 16 / 9;

/** Split-left overlap: a large camera on the left that overlaps the screen. */
const sideOverlapCameraSize = 34;
/** TV presenter: a large camera beside the screen, on the right. */
const presenterCameraSize = 30;

function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

/** Square camera frame for a 3×3 grid position, inset from the frame edges. */
export function getCameraFrameFromPreset(
  position: CameraPosition,
  size: number
): CameraFrame {
  const safeSize = clamp(size, 12, 64);
  const safeHeight = safeSize * compositionFrameAspect;
  const x = position.endsWith("left")
    ? 6
    : position.endsWith("center")
      ? 50 - safeSize / 2
      : 94 - safeSize;
  const y = position.startsWith("top")
    ? 7
    : position.startsWith("middle")
      ? 50 - safeHeight / 2
      : 93 - safeHeight;

  return {
    x: clamp(x, 0, Math.max(0, 100 - safeSize)),
    y: clamp(y, 0, Math.max(0, 100 - safeHeight)),
    size: safeSize
  };
}

/**
 * Where a preset puts the camera. Bubble layouts use the chosen grid position
 * and size; overlap and presenter layouts have a fixed, larger camera.
 * Camera-only and side-by-side ignore the frame and use fixed placement.
 */
export function getLayoutPresetCameraFrame(
  layoutMode: LayoutMode,
  position: CameraPosition,
  size: number
): CameraFrame {
  switch (layoutMode) {
    case "side-overlap":
      return centeredVertically(8, sideOverlapCameraSize);
    case "presenter":
      return centeredVertically(67, presenterCameraSize);
    default:
      return getCameraFrameFromPreset(position, size);
  }
}

function centeredVertically(x: number, size: number): CameraFrame {
  return { x, y: 50 - (size * compositionFrameAspect) / 2, size };
}

export function getScreenFrameForAspectRatio(
  layoutMode: LayoutMode,
  aspectRatio: ScreenAspectRatio,
  intrinsicAspect: number | null = null
): PercentFrame {
  const bounds = getScreenFrameBounds(layoutMode);
  // The filled-screen preset must use the composition bounds themselves.
  // Fitting an aspect-ratio frame inside the regular inset bounds only made
  // object-fit crop the video inside a smaller rectangle, which looked the
  // same as the normal bubble preset.
  if (layoutMode === "bubble-fill") {
    return bounds;
  }
  return fitFrameInBounds(
    bounds,
    getScreenAspectRatioValue(aspectRatio, intrinsicAspect)
  );
}

export function getScreenFrameBounds(layoutMode: LayoutMode): PercentFrame {
  switch (layoutMode) {
    case "bubble-fill":
      return { x: 0, y: 0, width: 100, height: 100 };
    case "presenter":
      return { x: 6, y: 15, width: 60, height: 62 };
    case "side-overlap":
      return { x: 36, y: 10, width: 60, height: 76 };
    default:
      return { x: 4, y: 6, width: 92, height: 88 };
  }
}

function getScreenAspectRatioValue(
  aspectRatio: ScreenAspectRatio,
  intrinsicAspect: number | null
): number {
  switch (aspectRatio) {
    // "auto" sizes the frame to the recording itself so the frame (and the
    // selection border drawn on it) hugs the visible picture with no
    // letterbox gap. Falls back to 16:9 until the video metadata is known.
    case "auto":
      return intrinsicAspect && Number.isFinite(intrinsicAspect) && intrinsicAspect > 0
        ? intrinsicAspect
        : 16 / 9;
    case "16:10":
      return 16 / 10;
    case "4:3":
      return 4 / 3;
    case "16:9":
    default:
      return 16 / 9;
  }
}

function fitFrameInBounds(bounds: PercentFrame, aspectRatio: number): PercentFrame {
  const width = Math.min(
    bounds.width,
    (bounds.height * aspectRatio) / compositionFrameAspect
  );
  const height = (width * compositionFrameAspect) / aspectRatio;

  return {
    x: bounds.x + (bounds.width - width) / 2,
    y: bounds.y + (bounds.height - height) / 2,
    width,
    height
  };
}

/**
 * Preview sizes below are CSS pixels; the export scales them as if the
 * preview frame were this wide, so a 1920-wide export doubles them.
 */
export const previewReferenceWidth = 960;
/** Screen corner radius for each corner style, in preview pixels. */
export const screenCornerRadius: Record<VideoCornerStyle, number> = { flat: 0, soft: 16, round: 32 };
/** Camera border width (preview pixels) and colour for each border style. */
export const cameraBorders: Record<CameraBorderStyle, { width: number; color: string } | null> = {
  none: null,
  light: { width: 4, color: "#ffffff" },
  accent: { width: 3, color: "#f9a916" }
};
/** Corner radius of a rounded camera, in preview pixels. A circle rounds by half its shorter side. */
export const cameraRoundedRadius = 12;

/** Layouts where the screen sits in an aspect-ratio frame on the background. */
export function hasScreenFrame(layoutMode: LayoutMode): boolean {
  return layoutMode === "screen-only" || layoutMode === "bubble" || layoutMode === "bubble-fill" ||
    layoutMode === "presenter" || layoutMode === "side-overlap";
}

/** Layouts where the camera is a bubble the user places (and keyframes move). */
export function hasFreeformCamera(layoutMode: LayoutMode): boolean {
  return layoutMode === "bubble" || layoutMode === "bubble-fill" || layoutMode === "presenter" || layoutMode === "side-overlap";
}

export interface CompositionScreen {
  /** Where the clips sit, after the screen's own move and resize. */
  box: PercentFrame;
  fit: "contain" | "cover";
  /** Corner radius in preview pixels. */
  radius: number;
}

/** Where the preview draws the screen (and every other main clip) for a layout. */
export function getCompositionScreen(input: {
  layoutMode: LayoutMode;
  screenAspectRatio: ScreenAspectRatio;
  screenPosition: ScreenPositionState;
  videoCornerStyle: VideoCornerStyle;
}, intrinsicAspect: number | null): CompositionScreen {
  const frame = hasScreenFrame(input.layoutMode)
    ? getScreenFrameForAspectRatio(input.layoutMode, input.screenAspectRatio, intrinsicAspect)
    : input.layoutMode === "side-by-side"
      ? { x: 40, y: 0, width: 60, height: 100 }
      : { x: 0, y: 0, width: 100, height: 100 };
  const scale = clamp(input.screenPosition.scale / 100, 0.1, 4);
  return {
    box: {
      x: frame.x + frame.width * (1 - scale) / 2 + frame.width * input.screenPosition.x / 100,
      y: frame.y + frame.height * (1 - scale) / 2 + frame.height * input.screenPosition.y / 100,
      width: frame.width * scale,
      height: frame.height * scale
    },
    fit: input.layoutMode === "bubble-fill" || input.layoutMode === "side-by-side" ? "cover" : "contain",
    radius: screenCornerRadius[input.videoCornerStyle] ?? 0
  };
}

export interface CompositionCamera {
  box: PercentFrame;
  shape: CameraShape;
  border: { width: number; color: string } | null;
  /** Keyframes can move and resize it. */
  freeform: boolean;
}

/** Where the preview draws the camera for a layout; null when the layout hides it. */
export function getCompositionCamera(input: {
  layoutMode: LayoutMode;
  cameraFrame: CameraFrame;
  cameraShape: CameraShape;
  cameraBorderStyle: CameraBorderStyle;
}): CompositionCamera | null {
  const border = cameraBorders[input.cameraBorderStyle] ?? null;
  switch (input.layoutMode) {
    case "screen-only":
      return null;
    case "camera-only":
      return { box: { x: 0, y: 0, width: 100, height: 100 }, shape: input.cameraShape, border, freeform: false };
    case "side-by-side":
      return { box: { x: 0, y: 0, width: 40, height: 100 }, shape: "square", border: null, freeform: false };
    default: {
      const { x, y, size } = input.cameraFrame;
      return { box: { x, y, width: size, height: size * compositionFrameAspect }, shape: input.cameraShape, border, freeform: true };
    }
  }
}
