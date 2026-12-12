/**
 * Plans the export's layout from a saved project: which background, where the
 * screen and camera sit, and when the camera plays. The preview's own rules
 * live in shared/editor-domain/layout-presets.ts and canvas.ts.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import {
  backgroundLooks,
  customBackgroundShade
} from "../shared/editor-domain/backgrounds";
import { getCanvasLayout } from "../shared/editor-domain/canvas";
import { getKeyframeTrack } from "../shared/editor-domain/keyframes";
import { getCompositionCamera, getCompositionScreen } from "../shared/editor-domain/layout-presets";
import type { EditorStateSnapshot, KeyframeProperty, TimelineSegment } from "../shared/editor-domain/types";
import type { ExportShape } from "../shared/types";
import { retimeKeyframeTrack, type KeyframePoint } from "./keyframe-expression";
import type {
  CameraStagePlacement,
  TimelineCompositionBackground,
  TimelineCompositionCamera,
  TimelineCompositionLayout
} from "./layout-filters";

let cachedBackgroundsDirectory: string | null | undefined;

/** The built-in background pictures: copied beside the app when packaged, in the source tree otherwise. */
export function resolveBackgroundsDirectory(): string | null {
  if (cachedBackgroundsDirectory !== undefined) return cachedBackgroundsDirectory;
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "backgrounds") : null,
    // dist-electron/main or src/main -> repository root
    path.join(__dirname, "..", "..", "src", "renderer", "assets", "backgrounds")
  ];
  cachedBackgroundsDirectory = candidates.find(
    (candidate): candidate is string => Boolean(candidate) && existsSync(candidate!)
  ) ?? null;
  return cachedBackgroundsDirectory;
}

export function getExportBackground(
  state: Pick<EditorStateSnapshot, "backgroundStyle" | "customBackgroundImportId">,
  customPath: string | null
): TimelineCompositionBackground | null {
  if (state.backgroundStyle === "custom") {
    return customPath ? { kind: "image", path: customPath, shade: customBackgroundShade } : null;
  }
  const look = backgroundLooks[state.backgroundStyle];
  if (!look) return null;
  if (look.kind === "gradient") return { kind: "gradient", angle: look.angle, colors: look.colors };
  const directory = resolveBackgroundsDirectory();
  const file = directory ? path.join(directory, look.file) : null;
  return file && existsSync(file) ? { kind: "image", path: file, shade: look.shade } : null;
}

/**
 * Where the camera plays: the screen recording's clips on Video 1, inside the
 * export range, on the trimmed timeline's clock. Clips past the end of the
 * camera recording are left out.
 */
export function getCameraPieces(
  segments: readonly TimelineSegment[],
  screenItemId: string,
  trimStart: number,
  trimEnd: number,
  cameraDuration: number | null
): Array<{ start: number; end: number; sourceStart: number }> {
  return segments
    .filter((segment) => segment.track === "video" && segment.itemId === screenItemId)
    .map((segment) => {
      const from = Math.max(trimStart, segment.start);
      let to = Math.min(trimEnd, segment.end);
      const sourceStart = segment.sourceStart + (from - segment.start);
      if (cameraDuration !== null) to = Math.min(to, from + (cameraDuration - sourceStart));
      return { start: from - trimStart, end: to - trimStart, sourceStart };
    })
    .filter((piece) => piece.end - piece.start >= 0.04)
    .sort((a, b) => a.start - b.start);
}

export function planExportLayout(input: {
  state: EditorStateSnapshot;
  shape: ExportShape | undefined;
  /** Width / height of the screen recording, for the "auto" screen frame. */
  screenAspect: number | null;
  screenItemId: string;
  customBackgroundPath: string | null;
  camera: { path: string; duration: number | null } | null;
  trimStart: number;
  trimEnd: number;
  /** Timeline time to output time (trim and speed changes). */
  mapTime: (time: number) => number;
}): TimelineCompositionLayout {
  const { state } = input;
  const screen = getCompositionScreen(state, input.screenAspect);
  const background = getExportBackground(state, input.customBackgroundPath);
  let camera: TimelineCompositionCamera | null = null;
  if (input.camera) {
    const canvasLayout = input.shape ? getCanvasLayout(state.canvas, input.shape) : null;
    // A tall, square or portrait frame takes the camera off the stage into a
    // band or bubble, except a fitted picture with a bubble, which keeps it.
    const offstage = Boolean(canvasLayout && !(canvasLayout.screen === "fit" && canvasLayout.camera === "bubble"));
    let placement: TimelineCompositionCamera["placement"] | null = null;
    if (offstage) {
      placement = canvasLayout && canvasLayout.camera !== "hidden" ? { on: "frame", region: canvasLayout.camera } : null;
    } else {
      const composition = getCompositionCamera(state);
      if (composition) {
        const keyframes = state.keyframes ?? [];
        const trackOf = (property: KeyframeProperty): KeyframePoint[] | undefined => {
          const track = getKeyframeTrack(keyframes, "camera", property);
          return track.length > 0 ? retimeKeyframeTrack(track, input.trimStart, input.trimEnd, (time) => time - input.trimStart) : undefined;
        };
        const motion: CameraStagePlacement["motion"] = {
          ...(composition.freeform ? { x: trackOf("x"), y: trackOf("y"), scale: trackOf("scale") } : {}),
          opacity: trackOf("opacity")
        };
        placement = {
          on: "stage",
          box: composition.box,
          shape: composition.shape,
          border: composition.border,
          motion: Object.values(motion).some(Boolean) ? motion : undefined
        };
      }
    }
    if (placement) {
      const pieces = getCameraPieces(state.timelineSegments, input.screenItemId, input.trimStart, input.trimEnd, input.camera.duration);
      camera = {
        path: input.camera.path,
        pieces,
        outputWindows: pieces.map((piece) => [
          input.mapTime(piece.start + input.trimStart),
          input.mapTime(piece.end + input.trimStart)
        ]),
        content: state.cameraContentTransform,
        placement
      };
    }
  }
  return { background, screen, camera };
}
