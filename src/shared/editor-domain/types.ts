/**
 * Serializable editor-domain contracts shared by the renderer, Electron main
 * process, MCP server, export worker, and tests. Keep this module free of
 * runtime dependencies so every process agrees on the persisted file shape.
 */
export type LayoutMode =
  | "screen-only"
  | "camera-only"
  | "bubble"
  | "bubble-fill"
  | "presenter"
  | "side-by-side"
  | "side-overlap";

export type BackgroundStyle =
  | "real-world-1" | "real-world-2" | "real-world-3" | "real-world-4"
  | "real-world-5" | "real-world-6" | "gradient-1" | "gradient-2"
  | "gradient-3" | "animated-1" | "animated-2" | "animated-3" | "custom";
export type BackgroundCategory = "animated" | "image" | "gradient";
export type CameraPosition =
  | "top-left" | "top-center" | "top-right"
  | "middle-left" | "middle-center" | "middle-right"
  | "bottom-left" | "bottom-center" | "bottom-right";
export type CameraShape = "circle" | "rounded" | "square";
export type CameraBorderStyle = "none" | "light" | "accent";
export type VideoCornerStyle = "flat" | "soft" | "round";
export type ScreenAspectRatio = "auto" | "16:9" | "16:10" | "4:3";
/** "overlay" clips sit on Video 2 and above, drawn over the main video. */
export type TimelineTrackKind = "video" | "audio" | "overlay";
export type ClipShape = "square" | "rounded" | "circle";
export type ClipEntrance = "cut" | "slide" | "grow";
export type ClipCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
/**
 * Where a clip on Video 2 and above sits: a box (centre and size in percent of
 * the frame's width and height). Cover fills the box and crops the picture;
 * contain fits the whole picture inside it.
 */
export interface ClipPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  fit: "cover" | "contain";
  shape: ClipShape;
  border: boolean;
  entrance: ClipEntrance;
}
/** Video 2 and above, by overlay lane (0 is Video 2). */
export interface VideoTrackSettings {
  lane: number;
  hidden?: boolean;
  locked?: boolean;
}
export type ZoomSpeed = "slow" | "medium" | "fast";
export type ZoomEasing = "linear" | "ease-in" | "ease-out" | "ease-in-out" | "custom";
export type SpeedRate = 1 | 2 | 3 | 4 | 5;
export type SubtitleStyle = "clean" | "karaoke" | "boxed" | "pop";
export type TextAnimation = "none" | "fade" | "pop" | "slide-up";
export type TextFontFamily = "sans" | "rounded" | "serif" | "mono";
export type ClipTransitionType = "crossfade" | "fade-black" | "slide-left" | "wipe-left";
export type PreviewQuality = "high" | "low";
export type AgentMediaPlacement = "media-bin" | "timeline" | "background-audio" | "custom-background";
export type AgentMusicEngine = "lyria-clip" | "lyria-pro";
/** Filler words Clean up can find in the transcript. */
export type FillerWordKey = "um" | "uh" | "like" | "you-know" | "so";

export interface TimelineSegment {
  id: string;
  itemId: string;
  track: TimelineTrackKind;
  lane: number;
  start: number;
  end: number;
  sourceStart: number;
  /** Only automatically created clips awaiting media metadata may grow. */
  pendingDuration?: boolean;
  /** Clean up for just this clip, on top of the whole-video settings. */
  cleanup?: ClipAudioCleanup;
  /** This clip's own colour; otherwise the whole video's. */
  color?: ColorSettings;
  /** Only on Video 2 and above. */
  placement?: ClipPlacement;
}

/** Colour: sliders run -100 to 100 (vignette 0 to 100); 0 leaves the picture as it is. */
export interface ColorSettings {
  brightness: number;
  contrast: number;
  saturation: number;
  /** Negative is cooler (bluer), positive warmer. */
  temperature: number;
  vignette: number;
  /** id of an imported .cube LUT, applied after the sliders. */
  lut?: string | null;
}

/** A .cube LUT copied into the project. */
export interface ColorLut {
  id: string;
  name: string;
  relativePath: string;
  /** Points per side (33 means 33 × 33 × 33). */
  size: number;
}

/** "Even out loudness" targets, in LUFS. */
export type LoudnessTarget = -14 | -16 | -23;

export interface VoiceCleanup {
  /** Removes steady background noise: fans, hum, keyboard. */
  noise: boolean;
  /** 0–100. */
  noiseAmount: number;
  /** Levels the whole mix so quiet and loud parts end up the same. */
  loudness: boolean;
  target: LoudnessTarget;
}

export interface MusicDucking {
  /** Lowers background music while someone talks. */
  enabled: boolean;
  /** How far the music drops, in dB (3–24). */
  amount: number;
}

export interface ClipAudioCleanup {
  noise?: boolean;
  loudness?: boolean;
}

export interface ZoomEffect {
  id: string;
  start: number;
  end: number;
  speed: ZoomSpeed;
  easing?: ZoomEasing;
  bezier?: [number, number, number, number];
  scale: number;
  targetX: number;
  targetY: number;
}

export interface SpeedEffect {
  id: string;
  start: number;
  end: number;
  rate: SpeedRate;
}

/** A rendered transition centered on the cut between two adjacent video clips. */
export interface ClipTransition {
  id: string;
  fromSegmentId: string;
  toSegmentId: string;
  type: ClipTransitionType;
  duration: number;
}

export interface SubtitleWord { start: number; end: number; text: string }
/** A spoken word in the recording's own (source) time. */
export interface TranscriptWord { start: number; end: number; text: string }
export interface TranscriptSentence { id: string; words: TranscriptWord[] }
export type ClickEffect = "ripple" | "ring" | "off";

/** How recorded clicks and shortcuts show in the video (see pointer.ts). */
export interface CursorSettings {
  clickEffect: ClickEffect;
  clickColor: string;
  showShortcuts: boolean;
}

/** The video's frame: 16:9, 9:16, 1:1 or 4:5 (see canvas.ts). */
export type CanvasShape = "wide" | "tall" | "square" | "portrait";
/** fit: the whole 16:9 picture over a blurred fill; follow / crop: the picture fills the frame. */
export type ScreenFraming = "fit" | "follow" | "crop";
export type CanvasCamera = "bubble" | "band" | "hidden";
/** Where the crop is centred at a moment, in percent of the 16:9 picture's width. */
export interface FramingPoint { time: number; x: number }
/** One shape's own layout, so the vertical cut never moves the 16:9 one. */
export interface CanvasLayout {
  screen: ScreenFraming;
  /** Crop centre, percent of the picture width, when there are no points. */
  x: number;
  camera: CanvasCamera;
  points: FramingPoint[];
  /** Seconds the crop takes to glide to the next point. */
  smoothing: number;
}
export interface CanvasSettings {
  shape: CanvasShape;
  layouts: Partial<Record<Exclude<CanvasShape, "wide">, CanvasLayout>>;
}

/** What a keyframe animates: the camera, or a text overlay ("text:<id>"). */
export type KeyframeTarget = "camera" | `text:${string}`;
/** x and y: the centre in percent of the frame; scale: times the set size; opacity: 0 to 1. */
export type KeyframeProperty = "x" | "y" | "scale" | "opacity";
/** How the value travels from this keyframe to the next one. */
export type KeyframeEasing = "linear" | "smooth" | "overshoot" | "hold";
export interface Keyframe {
  target: KeyframeTarget;
  property: KeyframeProperty;
  time: number;
  value: number;
  easing: KeyframeEasing;
}

/** The recording as text; words stay here after they are cut from the timeline. */
export interface Transcript {
  /** The recording the words belong to (its video clips map them onto the timeline). */
  itemId: string;
  sentences: TranscriptSentence[];
}
/** One language's text for each original subtitle line, keyed by the line's id. */
export interface SubtitleTranslation {
  /** BCP 47 style code, e.g. "es" or "pt-BR". */
  language: string;
  name: string;
  /** Translated text by original subtitle id. */
  lines: Record<string, string>;
}
export interface SubtitleSegment {
  id: string;
  start: number;
  end: number;
  text: string;
  words?: SubtitleWord[];
}

/** Timed freeform text rendered independently from captions/subtitles. */
export interface TextOverlay {
  id: string;
  start: number;
  end: number;
  text: string;
  x: number;
  y: number;
  size: number;
  color: string;
  /** Optional for compatibility with projects saved before typography controls. */
  fontFamily?: TextFontFamily;
  /** Percentage opacity; older projects default to 100. */
  opacity?: number;
  weight: 400 | 600 | 700 | 800;
  animation: TextAnimation;
}

/** A flag on the timeline; chapter markers become chapters on export. */
export interface TimelineMarker {
  id: string;
  time: number;
  title: string;
  chapter: boolean;
}

export type WatermarkCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

/** An image pinned to a corner of the whole video, such as a logo. */
export interface Watermark {
  /** An imported image in the project. */
  importId: string;
  corner: WatermarkCorner;
  /** Percent, 10–100. */
  opacity: number;
  /** Width as a percent of the video's width, 4–40. */
  size: number;
}

export type ShapeKind = "arrow" | "box" | "highlight" | "step" | "callout" | "spotlight";
export type ShapeAnimation = "none" | "draw" | "pop";

/**
 * An arrow, box, highlight, numbered step, callout or spotlight drawn over the
 * video, in percent of the frame like text overlays. An arrow runs from (x, y)
 * to (x + width, y + height), so its width and height can be negative; every
 * other shape is the box itself. Steps number themselves in time order.
 */
export interface ShapeOverlay {
  id: string;
  kind: ShapeKind;
  start: number;
  end: number;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  /** Pixels at 1080p, for arrows and boxes. */
  lineWidth: number;
  animation: ShapeAnimation;
  /** The callout's words. */
  text?: string;
}

export type RedactionStyle = "blur" | "pixelate" | "solid";

/** Where a followed area is at one moment: timeline seconds, box corner in percent. */
export interface RedactionKeyframe {
  time: number;
  x: number;
  y: number;
}

/**
 * A hidden area over the screen recording. The box is in percent of the
 * video picture; with `track`, it moves with the page as it scrolls.
 */
export interface Redaction {
  id: string;
  label: string;
  start: number;
  end: number;
  x: number;
  y: number;
  width: number;
  height: number;
  style: RedactionStyle;
  /** 1–100: how strong the blur or how big the pixels are. */
  strength: number;
  follow: boolean;
  track?: RedactionKeyframe[] | null;
  /** Off keeps the area in the project without hiding anything. */
  enabled?: boolean;
}

export type BrandKitPart = "watermark" | "intro" | "outro" | "lower_third";

/** A name card in the lower-left corner: brand-colour bar, name and role. */
export interface LowerThird {
  start: number;
  end: number;
  name: string;
  role: string;
  /** The brand colour of the bar. */
  color: string;
  fontFamily?: TextFontFamily;
}

/** Clips the brand kit added, so they can be found and taken out again. */
export interface BrandParts {
  introSegmentId: string | null;
  outroSegmentId: string | null;
}

export interface PendingBrandKit {
  requestId: string;
  parts: BrandKitPart[];
}

export interface ScreenPositionState { x: number; y: number; scale: number }
export interface CameraFrame { x: number; y: number; size: number }
export interface CameraContentTransform { x: number; y: number; scale: number; mirrored: boolean }
export type AudioLevelState = Record<string, { volume: number; muted: boolean }>;
export interface TrimRange { start: number; end: number }

/** One-shot renderer command persisted by an AI edit and consumed by the open app. */
export interface PendingMediaImport {
  requestId: string;
  paths: string[];
  placement: AgentMediaPlacement;
  timelineStart: number;
}

/** One-shot Lyria command consumed by the open app so provider keys stay in Electron. */
export interface PendingMusicGeneration {
  requestId: string;
  engine: AgentMusicEngine;
  prompt: string;
  lyrics: string;
}

export interface EditorStateSnapshot {
  v: 2;
  timelineSegments: TimelineSegment[];
  zoomEffects: ZoomEffect[];
  speedEffects: SpeedEffect[];
  /** Optional so existing schema-v2 projects load without a visible migration. */
  transitions?: ClipTransition[];
  subtitles: SubtitleSegment[];
  /** Optional so schema-v2 projects saved before text overlays still load. */
  textOverlays?: TextOverlay[];
  /** Optional so projects saved before markers still load. */
  markers?: TimelineMarker[];
  watermark?: Watermark | null;
  redactions?: Redaction[];
  shapeOverlays?: ShapeOverlay[];
  voiceCleanup?: VoiceCleanup;
  musicDucking?: MusicDucking;
  /** Colour for every video clip without its own. */
  color?: ColorSettings;
  colorLuts?: ColorLut[];
  /** Subtitles in other languages, on the original timing. */
  subtitleTranslations?: SubtitleTranslation[];
  /** The language shown in the preview and burned in; null for the original. */
  subtitleShownLanguage?: string | null;
  /** Word timings kept for Edit by transcript; created on the first cut. */
  transcript?: Transcript | null;
  /** Click effects and shortcut pills from the recorded pointer data. */
  cursor?: CursorSettings | null;
  canvas?: CanvasSettings | null;
  keyframes?: Keyframe[];
  videoTracks?: VideoTrackSettings[];
  lowerThird?: LowerThird | null;
  brandParts?: BrandParts;
  subtitleLanguage: string | null;
  subtitleStyle: SubtitleStyle;
  layoutMode: LayoutMode;
  backgroundStyle: BackgroundStyle;
  activeBackgroundCategory: BackgroundCategory;
  cameraSize: number;
  cameraPosition: CameraPosition;
  cameraShape: CameraShape;
  cameraBorderStyle: CameraBorderStyle;
  cameraContentTransform: CameraContentTransform;
  videoCornerStyle: VideoCornerStyle;
  screenPosition: ScreenPositionState;
  screenAspectRatio: ScreenAspectRatio;
  cameraFrame: CameraFrame;
  masterVolume: number;
  audioLevels: AudioLevelState;
  backgroundAudioIds: string[];
  customBackgroundImportId: string | null;
  trimRange: TrimRange;
  /** Optional so older schema-v2 projects remain valid without migration. */
  previewQuality?: PreviewQuality;
  timelineZoom?: number;
  previewZoom?: number;
  pendingMediaImport?: PendingMediaImport | null;
  pendingMusicGeneration?: PendingMusicGeneration | null;
  pendingBrandKit?: PendingBrandKit | null;
}

export interface EditorImportRecord {
  id: string;
  name: string;
  kind: "video" | "audio" | "image";
  extension: string;
  duration: number | null;
  relativePath: string;
}

export interface EditorMutation {
  source: "editor" | "agent";
  at: string;
  editId: string | null;
  summary: string | null;
}

export interface EditorDocument {
  schemaVersion: 2;
  revision: number;
  savedAt: string;
  state: EditorStateSnapshot;
  imports: EditorImportRecord[];
  lastMutation: EditorMutation;
}

/**
 * Constrained operations available to an external editing agent. Zoom and
 * speed are first-class editor effects; callers can inspect exportCapabilities
 * separately before claiming that a particular exporter renders them.
 */
export type EditorEditOperation =
  | {
      type: "remove_ranges";
      ranges: Array<{ start: number; end: number }>;
      ripple: true;
      /** Background music keeps playing through each cut and just ends sooner. */
      keepBackgroundAudio?: boolean;
    }
  /** Cuts every silence of at least minDuration seconds, keeping padding next to speech. */
  | { type: "remove_pauses"; minDuration: number; padding?: number }
  /** Cuts the chosen filler words, using the transcript's word timings. */
  | { type: "remove_filler_words"; words: FillerWordKey[] }
  | { type: "split_clip"; segmentId: string; at: number }
  | { type: "trim_clip"; segmentId: string; timelineStart?: number; timelineEnd?: number }
  | { type: "delete_clip"; segmentId: string; ripple: boolean }
  | { type: "move_clip"; segmentId: string; timelineStart: number; lane?: number }
  | { type: "sequence_clips"; segmentIds: string[]; start: number; gap: number }
  | { type: "set_audio"; itemId: string; gainDb: number; muted: boolean }
  | { type: "set_audio_lane"; lane: number; gainDb: number; muted: boolean }
  | { type: "set_master_volume"; volume: number }
  | { type: "set_voice_cleanup"; noise?: boolean; noiseAmount?: number; loudness?: boolean; target?: LoudnessTarget; segmentId?: string }
  | { type: "set_music_ducking"; enabled?: boolean; amount?: number }
  | {
    type: "set_color";
    /** One clip; otherwise the whole video. */
    segmentId?: string;
    look?: "none" | "clean" | "warm" | "cool" | "mono" | "punchy";
    brightness?: number;
    contrast?: number;
    saturation?: number;
    temperature?: number;
    vignette?: number;
    lut?: string | null;
    /** Back to the original colours (a clip then follows the whole video again). */
    reset?: boolean;
  }
  | { type: "set_background_audio"; itemIds: string[] }
  | { type: "set_layout"; layoutMode: LayoutMode }
  | {
      type: "set_background";
      style: BackgroundStyle;
      category: BackgroundCategory;
      customImportId?: string | null;
    }
  | {
      type: "set_camera";
      size?: number;
      position?: CameraPosition;
      shape?: CameraShape;
      borderStyle?: CameraBorderStyle;
      contentTransform?: CameraContentTransform;
      frame?: CameraFrame;
    }
  | {
      type: "set_screen";
      position?: ScreenPositionState;
      aspectRatio?: ScreenAspectRatio;
      cornerStyle?: VideoCornerStyle;
    }
  | { type: "set_text_overlay"; overlay: TextOverlay }
  | { type: "remove_text_overlay"; id: string }
  | { type: "set_subtitle_preferences"; language?: string | null; style?: SubtitleStyle; shownLanguage?: string | null }
  | { type: "translate_subtitles"; language: string; name?: string; lines: Array<{ id: string; text: string }> }
  | { type: "remove_subtitle_language"; language: string }
  | { type: "cut_words"; cuts: Array<{ sentenceId: string; fromWord?: number; toWord?: number }> }
  | { type: "restore_words"; sentenceIds?: string[] }
  /** How clicks and shortcuts from the recorded pointer data show in the video. */
  | { type: "set_cursor"; clickEffect?: ClickEffect; clickColor?: string; showShortcuts?: boolean }
  /** Zooms that follow the recorded clicks; replaces earlier click zooms. */
  | { type: "zoom_on_clicks"; depth: 1.5 | 2 | 2.5 }
  | { type: "set_canvas_shape"; shape: CanvasShape }
  | {
      type: "set_keyframes";
      target: KeyframeTarget;
      /** Added or replaced (same property and time). */
      keyframes: Array<{ property: KeyframeProperty; time: number; value: number; easing?: KeyframeEasing }>;
      /** Clear the target's other keyframes for these properties first. */
      replace?: boolean;
    }
  | { type: "remove_keyframes"; target: KeyframeTarget; property?: KeyframeProperty; times?: number[] }
  | { type: "add_video_track" }
  | {
      type: "move_clip_to_track";
      /** An existing clip to move; or itemId to add a new clip of that media. */
      segmentId?: string;
      itemId?: string;
      /** 1 is Video 1, the main video; 2 and up are drawn over it. */
      track: number;
      start?: number;
      end?: number;
      sourceStart?: number;
    }
  | {
      type: "set_clip_placement";
      segmentId: string;
      corner?: ClipCorner;
      size?: "small" | "medium" | "large";
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      fit?: "cover" | "contain";
      shape?: ClipShape;
      border?: boolean;
      entrance?: ClipEntrance;
    }
  | { type: "set_video_track"; track: number; hidden?: boolean; locked?: boolean }
  | {
      type: "set_screen_crop";
      /** A shape other than 16:9; defaults to the current canvas shape. */
      shape?: Exclude<CanvasShape, "wide">;
      screen?: ScreenFraming;
      x?: number;
      camera?: CanvasCamera;
      smoothing?: number;
      /** Replaces the framing points. With screen "follow" and no points, they come from the pointer. */
      points?: FramingPoint[];
    }
  | {
      type: "set_editor_view";
      previewQuality?: PreviewQuality;
      timelineZoom?: number;
      previewZoom?: number;
    }
  | {
      type: "import_media";
      paths: string[];
      placement: AgentMediaPlacement;
      timelineStart?: number;
    }
  | {
      type: "generate_music";
      engine: AgentMusicEngine;
      prompt: string;
      lyrics?: string;
    }
  | {
      type: "set_zoom";
      id: string;
      start: number;
      end: number;
      speed: ZoomSpeed;
      easing?: ZoomEasing;
      bezier?: [number, number, number, number];
      scale: number;
      targetX: number;
      targetY: number;
    }
  | { type: "remove_zoom"; id: string }
  | { type: "set_speed"; id: string; start: number; end: number; rate: SpeedRate }
  | { type: "remove_speed"; id: string }
  | { type: "set_transition"; fromSegmentId: string; toSegmentId: string; transition: ClipTransitionType; duration: number }
  | { type: "remove_transition"; fromSegmentId: string; toSegmentId: string }
  | { type: "replace_subtitles"; language: string | null; style: SubtitleStyle; segments: SubtitleSegment[] }
  | { type: "update_subtitle"; id: string; start?: number; end?: number; text?: string }
  | { type: "set_export_range"; start: number; end: number }
  | { type: "set_marker"; marker: TimelineMarker }
  | { type: "remove_marker"; id: string }
  /** Replaces every chapter with these, after checking them against YouTube's rules. */
  | { type: "set_chapters"; chapters: Array<{ time: number; title: string }> }
  /** Hides an area of the screen recording. */
  | { type: "add_redaction"; redaction: Omit<Redaction, "track"> }
  /** Changes a hidden area; moving or resizing it clears its tracked path. */
  | { type: "update_redaction"; id: string; changes: Partial<Omit<Redaction, "id" | "track">> }
  | { type: "remove_redaction"; id: string }
  | { type: "set_shape_overlay"; shape: ShapeOverlay }
  | { type: "remove_shape_overlay"; id: string }
  /** Asks the open editor to add parts of the saved brand kit. */
  | { type: "apply_brand_kit"; parts?: BrandKitPart[] }
  /** Sets or changes the watermark; importId null removes it. */
  | { type: "set_watermark"; importId?: string | null; corner?: WatermarkCorner; opacity?: number; size?: number };

export interface EditorEditResult {
  state: EditorStateSnapshot;
  affectedClipIds: string[];
  warnings: string[];
  previousDuration: number;
  duration: number;
}
