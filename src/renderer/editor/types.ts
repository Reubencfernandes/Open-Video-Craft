/**
 * Editor-only types (tools, layout modes, timeline segments/clips, effects,
 * subtitles) and shared constants (frame rate, drag mime type).
 */
import type { ImportedMediaKind } from "../../shared/types";
import type {
  CameraFrame,
  TimelineSegment,
  TimelineTrackKind
} from "../../shared/editor-domain";

export type {
  BackgroundCategory,
  BackgroundStyle,
  CameraBorderStyle,
  CameraContentTransform,
  CameraFrame,
  CameraPosition,
  CameraShape,
  ClipTransition,
  ClipTransitionType,
  LayoutMode,
  ScreenAspectRatio,
  SpeedEffect,
  SpeedRate,
  SubtitleSegment,
  SubtitleStyle,
  SubtitleWord,
  TextAnimation,
  TextFontFamily,
  TextOverlay,
  TimelineMarker,
  TimelineSegment,
  TimelineTrackKind,
  VideoCornerStyle,
  LowerThird,
  Redaction,
  RedactionStyle,
  ShapeAnimation,
  ShapeKind,
  ShapeOverlay,
  LoudnessTarget,
  MusicDucking,
  VoiceCleanup,
  ColorLut,
  ColorSettings,
  Watermark,
  ZoomEasing,
  ZoomEffect,
  ZoomSpeed
} from "../../shared/editor-domain";

export type MediaPanel = "all" | "video" | "audio" | "image";

/** Clean up audio settings; null until the user turns something on. */
/** Colour for the whole video, and the .cube LUTs imported into the project. */
/** Subtitles in other languages, and the one the preview shows (null: the original). */
export type TranslationState = {
  translations: import("../../shared/editor-domain").SubtitleTranslation[];
  shown: string | null;
};

export type ColorState = {
  color: import("../../shared/editor-domain").ColorSettings | null;
  luts: import("../../shared/editor-domain").ColorLut[];
};

export type AudioCleanupState = {
  voice: import("../../shared/editor-domain").VoiceCleanup | null;
  ducking: import("../../shared/editor-domain").MusicDucking | null;
};
export type EditorTool =
  | "media"
  | "layout"
  | "audio"
  | "music"
  | "assistant"
  | "zoom"
  | "cursor"
  | "animate"
  | "speed"
  | "cleanup"
  | "markers"
  | "hide"
  | "transitions"
  | "subtitles"
  | "text"
  | "style";
export type TimelineTrimEdge = "start" | "end";

export type EditorMediaItem = {
  id: string;
  name: string;
  url: string;
  kind: ImportedMediaKind;
  origin: "project" | "imported";
  track: "screen" | "camera" | "audio" | "imported";
  duration: number | null;
  importId?: string;
  extension?: string;
};

export type TimelineMediaClip = {
  id: string;
  item: EditorMediaItem;
  track: TimelineTrackKind;
  lane: number;
  start: number;
  duration: number;
  sourceStart: number;
};

export type TimelineContextMenu = {
  x: number;
  y: number;
  time: number;
  segmentId: string | null;
} | null;

/** Stable semantic identity for one visible timeline row. */
export type TimelineLaneId =
  | "video"
  | "zoom"
  | "speed"
  | "subtitles"
  | "text"
  | "hide"
  | "framing"
  | `keyframes:${string}`
  | `overlay:${number}`
  | `audio:${number}`;

/** Time and lane span painted by a mouse marquee gesture on the timeline. */
export type TimelineRangeSelection = {
  start: number;
  end: number;
  laneIds: TimelineLaneId[];
  /** True only while the pointer is actively resizing the marquee. */
  dragging?: boolean;
};

export type ScreenLayoutDragMode = "move" | "resize-nw" | "resize-ne" | "resize-sw" | "resize-se";

export type ScreenLayoutDrag = {
  mode: ScreenLayoutDragMode;
  startClientX: number;
  startClientY: number;
  startPosition: {
    x: number;
    y: number;
    scale: number;
  };
  boundsWidth: number;
  boundsHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  startBoundsLeft: number;
  startBoundsTop: number;
  translationWidth: number;
  translationHeight: number;
};

export type CameraLayoutDrag = {
  mode: ScreenLayoutDragMode;
  startClientX: number;
  startClientY: number;
  startFrame: CameraFrame;
  canvasWidth: number;
  canvasHeight: number;
};

export type TimelineTrimDrag = {
  segmentId: string;
  edge: TimelineTrimEdge;
  originalSegments: TimelineSegment[];
};

export const frameRate = 30;
export const mediaDragType = "application/x-ovc-media-id";
export const textDragType = "application/x-ovc-new-text";
export const transitionDragType = "application/x-ovc-transition";
