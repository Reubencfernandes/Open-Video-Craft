/**
 * Several video tracks: Video 1 is the main video; clips on Video 2 and above
 * ("overlay" clips) are drawn over it, the highest track in front, each in its
 * own box. The preview and the export both read placements through here.
 */
import type {
  ClipCorner,
  ClipEntrance,
  ClipPlacement,
  ClipShape,
  EditorStateSnapshot,
  TimelineSegment,
  VideoTrackSettings
} from "./types";

export const clipShapes: ClipShape[] = ["square", "rounded", "circle"];
export const clipEntrances: ClipEntrance[] = ["cut", "slide", "grow"];
export const clipCorners: ClipCorner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];
export const clipSizes = { small: 22, medium: 32, large: 45 } as const;
export const clipEntranceSeconds = 0.4;
/** The frame is 16:9: a box this many percent wide is this × 16/9 percent tall when square. */
const frameAspect = 16 / 9;
/** Gap to the frame's edge, in percent of its width (the same pixels vertically). */
const cornerMargin = 3;

/** The number shown on a track: Video 2 is overlay lane 0. */
export function getOverlayTrackNumber(lane: number): number {
  return lane + 2;
}

/** Height in percent of the frame for a box `width` percent wide with this picture aspect. */
function boxHeight(width: number, aspect: number): number {
  return width * frameAspect / aspect;
}

export function createClipPlacement(kind: "video" | "image" = "video"): ClipPlacement {
  return { ...placeInCorner("bottom-right", clipSizes.medium, 16 / 9), fit: kind === "image" ? "contain" : "cover", shape: kind === "image" ? "square" : "rounded", border: false, entrance: "cut" };
}

function placeInCorner(corner: ClipCorner, width: number, aspect: number): Pick<ClipPlacement, "x" | "y" | "width" | "height"> {
  const height = Math.min(100, boxHeight(width, aspect));
  const marginY = cornerMargin * frameAspect;
  return {
    x: round(corner.endsWith("left") ? cornerMargin + width / 2 : 100 - cornerMargin - width / 2),
    y: round(corner.startsWith("top") ? marginY + height / 2 : 100 - marginY - height / 2),
    width: round(width),
    height: round(height)
  };
}

/** The corner a placement is nearest to. */
export function getClipCorner(placement: Pick<ClipPlacement, "x" | "y">): ClipCorner {
  return `${placement.y < 50 ? "top" : "bottom"}-${placement.x < 50 ? "left" : "right"}` as ClipCorner;
}

/** Applies a set_clip_placement request to a placement. */
export function updateClipPlacement(
  current: ClipPlacement,
  change: {
    corner?: ClipCorner;
    size?: keyof typeof clipSizes;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    fit?: ClipPlacement["fit"];
    shape?: ClipShape;
    border?: boolean;
    entrance?: ClipEntrance;
  }
): ClipPlacement {
  let next: ClipPlacement = { ...current };
  if (change.shape) next.shape = change.shape;
  // A circle needs a square box; keep its centre.
  const aspect = next.shape === "circle" ? 1 : next.width / Math.max(1, next.height) * frameAspect;
  if (change.size || change.corner) {
    const width = change.size ? clipSizes[change.size] : next.width;
    next = { ...next, ...placeInCorner(change.corner ?? getClipCorner(next), width, aspect) };
  } else if (change.shape === "circle") {
    next.height = round(Math.min(100, boxHeight(next.width, 1)));
  }
  if (change.width !== undefined) next.width = change.width;
  if (change.height !== undefined) next.height = change.height;
  if (change.x !== undefined) next.x = change.x;
  if (change.y !== undefined) next.y = change.y;
  if (change.fit) next.fit = change.fit;
  if (change.border !== undefined) next.border = change.border;
  if (change.entrance) next.entrance = change.entrance;
  return next;
}

export function isClipPlacement(value: unknown): value is ClipPlacement {
  if (!value || typeof value !== "object") return false;
  const placement = value as Partial<ClipPlacement>;
  const inRange = (number: unknown, min: number, max: number) => typeof number === "number" && Number.isFinite(number) && number >= min && number <= max;
  return inRange(placement.x, -50, 150) && inRange(placement.y, -50, 150) && inRange(placement.width, 2, 100) && inRange(placement.height, 2, 100) &&
    (placement.fit === "cover" || placement.fit === "contain") && clipShapes.includes(placement.shape as ClipShape) &&
    typeof placement.border === "boolean" && clipEntrances.includes(placement.entrance as ClipEntrance);
}

export function isVideoTrackSettings(value: unknown): value is VideoTrackSettings {
  if (!value || typeof value !== "object") return false;
  const track = value as Partial<VideoTrackSettings>;
  return Number.isSafeInteger(track.lane) && (track.lane as number) >= 0 && (track.lane as number) < 8 &&
    (track.hidden === undefined || typeof track.hidden === "boolean") && (track.locked === undefined || typeof track.locked === "boolean");
}

/** Every overlay lane in use or added, lowest (furthest back) first. */
export function getOverlayLanes(state: Pick<EditorStateSnapshot, "timelineSegments" | "videoTracks">): number[] {
  const lanes = new Set<number>((state.videoTracks ?? []).map((track) => track.lane));
  for (const segment of state.timelineSegments) if (segment.track === "overlay") lanes.add(segment.lane);
  return [...lanes].sort((a, b) => a - b);
}

/** Overlay clips showing at `time`, back to front, skipping hidden tracks. */
export function getActiveOverlayClips(
  segments: readonly TimelineSegment[],
  tracks: readonly VideoTrackSettings[] | undefined,
  time: number
): TimelineSegment[] {
  const hidden = new Set((tracks ?? []).filter((track) => track.hidden).map((track) => track.lane));
  return segments
    .filter((segment) => segment.track === "overlay" && !hidden.has(segment.lane) && time >= segment.start && time < segment.end)
    .sort((a, b) => a.lane - b.lane);
}

/** 0 to 1 over the entrance; 1 for a cut. */
export function getEntranceProgress(placement: ClipPlacement, clipStart: number, time: number): number {
  if (placement.entrance === "cut") return 1;
  return Math.min(1, Math.max(0, (time - clipStart) / clipEntranceSeconds));
}

/** Where a sliding clip starts: past the nearest side edge. */
export function getSlideStartX(placement: ClipPlacement): number {
  return placement.x >= 50 ? 100 + placement.width / 2 : -placement.width / 2;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
