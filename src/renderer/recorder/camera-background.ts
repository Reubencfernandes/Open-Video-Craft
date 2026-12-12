/**
 * Camera background for the recorder (none, blur or an image behind you):
 * the saved setting, its caption, and the maths around the person
 * segmentation model. The model (MODNet) runs on this computer.
 */
export type CameraBackgroundMode = "none" | "blur" | "image";
export const cameraBackgroundModes: CameraBackgroundMode[] = ["none", "blur", "image"];

export type CameraBackgroundSettings = {
  mode: CameraBackgroundMode;
  /** A downscaled JPEG data URL, kept so the image survives restarts. */
  image: string | null;
};

export const cameraBackgroundModel = "Xenova/modnet";
export const cameraBackgroundStorageKey = "ovc.recorder.cameraBackground";
export const defaultCameraBackground: CameraBackgroundSettings = { mode: "none", image: null };

/** Longest side of a picked background image once it is stored. */
export const cameraBackgroundImageMaxSide = 1280;

export function describeCameraBackground(mode: CameraBackgroundMode): string {
  if (mode === "blur") return "Blurs everything behind you. Runs on this computer.";
  if (mode === "image") return "Puts an image behind you.";
  return "Your real background.";
}

export function parseCameraBackgroundSettings(raw: string | null): CameraBackgroundSettings {
  if (!raw) return defaultCameraBackground;
  try {
    const value = JSON.parse(raw) as Partial<CameraBackgroundSettings>;
    const image = typeof value.image === "string" && value.image.startsWith("data:image/") ? value.image : null;
    const mode = cameraBackgroundModes.includes(value.mode as CameraBackgroundMode)
      ? value.mode as CameraBackgroundMode
      : "none";
    return { mode: mode === "image" && !image ? "none" : mode, image };
  } catch {
    return defaultCameraBackground;
  }
}

/**
 * The size frames are shrunk to before segmentation. MODNet needs both sides
 * to be multiples of 32; small frames keep it fast enough for a live camera,
 * and the mask is smoothed when it is scaled back up.
 */
export function getSegmentationSize(width: number, height: number, longSide = 256): { width: number; height: number } {
  const scale = longSide / Math.max(1, width, height);
  const round = (value: number) => Math.max(64, Math.round(value * scale / 32) * 32);
  return { width: round(width), height: round(height) };
}

/** RGBA pixels to MODNet's input: planar RGB scaled to [-1, 1]. */
export function toModelInput(rgba: ArrayLike<number>, width: number, height: number): Float32Array {
  const plane = width * height;
  const input = new Float32Array(plane * 3);
  for (let index = 0; index < plane; index += 1) {
    input[index] = rgba[index * 4] / 127.5 - 1;
    input[plane + index] = rgba[index * 4 + 1] / 127.5 - 1;
    input[plane * 2 + index] = rgba[index * 4 + 2] / 127.5 - 1;
  }
  return input;
}

/** MODNet's matte (0 = background, 1 = person) as white RGBA pixels whose alpha is the matte. */
export function toMaskPixels(matte: ArrayLike<number>, width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const plane = width * height;
  const pixels = new Uint8ClampedArray(plane * 4);
  for (let index = 0; index < plane; index += 1) {
    const value = Math.min(1, Math.max(0, Number(matte[index]) || 0));
    pixels[index * 4] = 255;
    pixels[index * 4 + 1] = 255;
    pixels[index * 4 + 2] = 255;
    pixels[index * 4 + 3] = Math.round(value * 255);
  }
  return pixels;
}

/** Where to draw an image so it covers the whole frame, cropping the overflow. */
export function getCoverRect(
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number
): { x: number; y: number; width: number; height: number } {
  const scale = Math.max(targetWidth / Math.max(1, sourceWidth), targetHeight / Math.max(1, sourceHeight));
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  return { x: (targetWidth - width) / 2, y: (targetHeight - height) / 2, width, height };
}

/** Fits an image inside a square of `maxSide`, keeping its shape. */
export function fitInside(width: number, height: number, maxSide: number): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(1, width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
