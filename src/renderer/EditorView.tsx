/**
 * EditorView: the video editor window's composition root.
 *
 * This component intentionally contains no editing logic. It does three
 * things only:
 *
 *   1. Declares the editor's shared state (media library, timeline segments,
 *      effects, layout/style settings, selection).
 *   2. Wires that state into the focused hooks under ./editor/ that implement
 *      every behavior — persistence, derived view data, playback, viewport,
 *      media actions, export, preview layout, and the timeline controller
 *      facade (editing, drags, clipboard, effects, transcription, shortcuts).
 *   3. Renders the layout from the presentational components under ./editor/
 *      (ToolRail, EditorToolPanel, EditorPreviewPanel, EditorTimelineSection,
 *      ExportDialog, notifications).
 *
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import { emptyBrandState } from "./editor/editor-state-storage";
import type { BrandState } from "./editor/editor-state-storage";
import type {
  ProjectView
} from "../shared/types";
import { AiConnectionDialog } from "./editor/AiConnectionDialog";
import { ExportDialog } from "./editor/ExportDialog";
import type { PrivacyCheck } from "./editor/ExportDialog";
import { ExportFinishedCard } from "./editor/ExportFinishedCard";
import { EditorNotifications } from "./editor/EditorNotifications";
import { UpdateNotification } from "./notifications/UpdateNotification";
import { EditorPreviewPanel } from "./editor/EditorPreviewPanel";
import { EditorTimelineSection } from "./editor/EditorTimelineSection";
import { EditorToolPanel } from "./editor/EditorToolPanel";
import { EditorTopbar } from "./editor/EditorTopbar";
import { ToolRail } from "./editor/ToolRail";
import { WorkspaceResizeHandle } from "./editor/WorkspaceResizeHandle";
import {
  getCameraFrameFromPreset,
  getLayoutPresetCameraFrame
} from "./editor/layout-geometry";
import { MediaPanel } from "./editor/panels/MediaPanel";
import { useEditorDerivedData } from "./editor/useEditorDerivedData";
import { useKeyframeEditing } from "./editor/useKeyframeEditing";
import { useEditorExport } from "./editor/useEditorExport";
import { useEditorMediaActions } from "./editor/useEditorMediaActions";
import { useAssistantEngine } from "./editor/useAssistantEngine";
import { useAssistantChat } from "./editor/useGeminiChat";
import { useChatArchive, type ArchivedChat } from "./editor/panels/assistant/useChatArchive";
import { useMusicGeneration } from "./editor/useMusicGeneration";
import type { PreviewColor } from "./editor/PreviewVideo";
import { findActiveSubtitleAtTime } from "./editor/subtitle-time";
import { assistantEngineInfo } from "./editor/panels/assistant/assistantEngines";
import { useCleanupPreview } from "./editor/useCleanupPreview";
import { useEditorPlayback } from "./editor/useEditorPlayback";
import { useEditorPersistence } from "./editor/useEditorPersistence";
import { usePreviewQuality } from "./editor/usePreviewQuality";
import { usePreviewLayoutControls } from "./editor/usePreviewLayoutControls";
import { useTimelineController } from "./editor/useTimelineController";
import { useTimelineViewport } from "./editor/useTimelineViewport";
import { useWorkspacePanelResize } from "./editor/useWorkspacePanelResize";
import { useAppUpdateStatus } from "./useAppUpdateStatus";
import {
  formatSubtitleLanguage,
  whisperTranscriptionModelLabel
} from "./editor/subtitle-transcription";
import { canSplitTimelineSegmentAt, findSplittableTimelineSegment } from "./editor/timeline-utils";
import { getLinkedRecordingAudioIdsForSelection } from "./editor/timeline-links";
import { resolveTimelineClipPress } from "./editor/timeline-selection";
import { clampNumber, createId } from "./editor/utils";
import { getZoomPreviewTime } from "./editor/zoom-utils";
import {
  addBrandKitParts,
  applyCleanupCuts,
  getBrandPartState,
  getChapters,
  defaultMusicDucking,
  defaultVoiceCleanup,
  quietVoiceLufs,
  colorLooks,
  getSubtitlesInLanguage,
  isLanguageCode,
  applyEditorOperations,
  createTranscript,
  getTranscriptCutSeconds,
  getTranscriptView,
  translationLanguages,
  getAutoFix,
  getColorLookId,
  getColorStages,
  getEffectiveColor,
  isNeutralColor,
  neutralColor,
  parseCubeLut,
  getStepNumbers,
  shapeDefaults,
  removeBrandKitPart,
  sanitizeClipTransitions,
  validateClipTransitions,
  clickZoomPrefix,
  defaultCursorSettings,
  getScreenItemId,
  getShortcutPill,
  getTimelineClicks,
  getTimelineShortcuts,
  defaultCanvasSettings,
  getCanvasLayout,
  getFramingOffsetAt,
  getFramingWindow,
  getOverlayLanes,
  createClipPlacement
} from "../shared/editor-domain";
import { useEditorCleanup } from "./editor/useEditorCleanup";
import { describeMissingBrandPart, useBrandKit } from "./editor/useBrandKit";
import { areTimelineSegmentsEqual } from "./editor/timeline-utils";
import type { BrandKitFileKind } from "../shared/brand-kit";
import type {
  BrandKitPart,
  ColorSettings,
  CubeLut,
  EditorEditOperation,
  Transcript,
  CursorSettings,
  CanvasSettings,
  Keyframe,
  KeyframeTarget,
  VideoTrackSettings,
  ClickZoomDepth,
  PointerRecording,
  EditorStateSnapshot,
  LowerThird,
  PendingMediaImport,
  PendingMusicGeneration,
  Redaction,
  ShapeKind,
  ShapeOverlay,
  Watermark
} from "../shared/editor-domain";
import type {
  BackgroundCategory,
  BackgroundStyle,
  CameraBorderStyle,
  AudioCleanupState,
  ColorState,
  TranslationState,
  CameraContentTransform,
  CameraFrame,
  CameraPosition,
  CameraShape,
  ClipTransition,
  EditorMediaItem,
  EditorTool,
  LayoutMode,
  MediaPanel as MediaPanelTab,
  ScreenAspectRatio,
  SpeedEffect,
  SubtitleSegment,
  SubtitleStyle,
  TextOverlay,
  TimelineMarker,
  TimelineContextMenu,
  TimelineRangeSelection,
  TimelineSegment,
  VideoCornerStyle,
  ZoomEffect
} from "./editor/types";
import { mediaDragType } from "./editor/types";
import { createAuxHistory } from "./editor/aux-history";

/** The timed parts of the edit, besides clips, that a Clean up cut moves. */
/** Everything besides the clips that an edit of the whole project can change. */
type SnapshotAuxState = {
  subtitles: SubtitleSegment[];
  textOverlays: TextOverlay[];
  zoomEffects: ZoomEffect[];
  speedEffects: SpeedEffect[];
  transitions: ClipTransition[];
  trimRange: { start: number; end: number };
  markers: TimelineMarker[];
  redactions: Redaction[];
  shapeOverlays: ShapeOverlay[];
  audioCleanup: AudioCleanupState;
  colorState: ColorState;
  translationState: TranslationState;
  transcript: Transcript | null;
  cursorSettings: CursorSettings | null;
  canvasSettings: CanvasSettings | null;
  keyframes: Keyframe[];
  videoTracks: VideoTrackSettings[];
  /** The watermark is left out: no timeline edit changes it. */
  brand: Pick<BrandState, "lowerThird" | "brandParts">;
};

/** Housekeeping only trims clip ends to the measured media length, so ends are left out. */
type RedactionExposure = { redactionId: string; edge: "before" | "after"; at: number; seconds: number };

function formatClock(seconds: number): string {
  const whole = Math.max(0, seconds);
  const minutes = Math.floor(whole / 60);
  return `${String(minutes).padStart(2, "0")}:${(whole - minutes * 60).toFixed(1).padStart(4, "0")}`;
}

function getSegmentsKey(segments: TimelineSegment[]): string {
  return segments.map((segment) => `${segment.id}@${segment.lane}:${segment.start.toFixed(2)}`).join("|");
}

function auxFromSnapshot(snapshot: EditorStateSnapshot): SnapshotAuxState {
  return {
    subtitles: snapshot.subtitles,
    textOverlays: snapshot.textOverlays ?? [],
    zoomEffects: snapshot.zoomEffects,
    speedEffects: snapshot.speedEffects,
    transitions: snapshot.transitions ?? [],
    trimRange: snapshot.trimRange,
    markers: snapshot.markers ?? [],
    redactions: snapshot.redactions ?? [],
    shapeOverlays: snapshot.shapeOverlays ?? [],
    audioCleanup: { voice: snapshot.voiceCleanup ?? null, ducking: snapshot.musicDucking ?? null },
    colorState: { color: snapshot.color ?? null, luts: snapshot.colorLuts ?? [] },
    translationState: { translations: snapshot.subtitleTranslations ?? [], shown: snapshot.subtitleShownLanguage ?? null },
    transcript: snapshot.transcript ?? null,
    cursorSettings: snapshot.cursor ?? null,
    canvasSettings: snapshot.canvas ?? null,
    keyframes: snapshot.keyframes ?? [],
    videoTracks: snapshot.videoTracks ?? [],
    brand: {
      lowerThird: snapshot.lowerThird ?? null,
      brandParts: snapshot.brandParts ?? emptyBrandState.brandParts
    }
  };
}

export function EditorView() {
  const [projectId, setProjectId] = useState(() =>
    new URLSearchParams(window.location.search).get("projectId")
  );
  const [project, setProject] = useState<ProjectView | null>(null);
  // Name the user typed for a not-yet-created edit; applied when the project is
  // first saved to disk. Once a project exists, renames persist immediately.
  const [pendingProjectName, setPendingProjectName] = useState("");
  const [importedMedia, setImportedMedia] = useState<EditorMediaItem[]>([]);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [activePanel, setActivePanel] = useState<MediaPanelTab>("all");
  const [activeTool, setActiveTool] = useState<EditorTool>("media");
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("bubble");
  // New compositions start on the warm Ember background so the canvas matches
  // the editor's neutral/amber palette; saved projects keep their own choice.
  const [backgroundStyle, setBackgroundStyle] = useState<BackgroundStyle>("real-world-6");
  const [activeBackgroundCategory, setActiveBackgroundCategory] =
    useState<BackgroundCategory>("image");
  const [customBackgroundUrl, setCustomBackgroundUrl] = useState<string | null>(null);
  const [customBackgroundImportId, setCustomBackgroundImportId] = useState<string | null>(null);
  const [screenPosition, setScreenPosition] = useState({
    x: 0,
    y: 0,
    scale: 100
  });
  const [screenAspectRatio, setScreenAspectRatio] = useState<ScreenAspectRatio>("auto");
  const [screenMediaAspect, setScreenMediaAspect] = useState<number | null>(null);
  const [cameraSize, setCameraSize] = useState(24);
  const [cameraPosition, setCameraPosition] = useState<CameraPosition>("bottom-right");
  const [cameraFrame, setCameraFrame] = useState<CameraFrame>(() =>
    getCameraFrameFromPreset("bottom-right", 24)
  );
  const [cameraContentTransform, setCameraContentTransform] =
    useState<CameraContentTransform>({
      x: 0,
      y: 0,
      scale: 100,
      mirrored: false
    });
  const [cameraShape, setCameraShape] = useState<CameraShape>("circle");
  const [cameraBorderStyle, setCameraBorderStyle] = useState<CameraBorderStyle>("light");
  const [videoCornerStyle, setVideoCornerStyle] = useState<VideoCornerStyle>("soft");
  const [masterVolume, setMasterVolume] = useState(100);
  const [audioLevels, setAudioLevels] = useState<
    Record<string, { volume: number; muted: boolean }>
  >({});
  const [backgroundAudioIds, setBackgroundAudioIds] = useState<string[]>([]);
  const [zoomEffects, setZoomEffects] = useState<ZoomEffect[]>([]);
  const [selectedZoomId, setSelectedZoomId] = useState<string | null>(null);
  const [zoomPreviewTime, setZoomPreviewTime] = useState<number | null>(null);
  const [speedEffects, setSpeedEffects] = useState<SpeedEffect[]>([]);
  const [transitions, setTransitions] = useState<ClipTransition[]>([]);
  const [selectedTransitionId, setSelectedTransitionId] = useState<string | null>(null);
  const [selectedSpeedId, setSelectedSpeedId] = useState<string | null>(null);
  const [subtitles, setSubtitles] = useState<SubtitleSegment[]>([]);
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<string | null>(null);
  const [textOverlays, setTextOverlays] = useState<TextOverlay[]>([]);
  const [markers, setMarkers] = useState<TimelineMarker[]>([]);
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);
  const [brandState, setBrandState] = useState<BrandState>(emptyBrandState);
  const [redactions, setRedactions] = useState<Redaction[]>([]);
  const [shapeOverlays, setShapeOverlays] = useState<ShapeOverlay[]>([]);
  const [audioCleanup, setAudioCleanup] = useState<AudioCleanupState>({ voice: null, ducking: null });
  const [colorState, setColorState] = useState<ColorState>({ color: null, luts: [] });
  const [translationState, setTranslationState] = useState<TranslationState>({ translations: [], shown: null });
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [cursorSettings, setCursorSettings] = useState<CursorSettings | null>(null);
  const [canvasSettings, setCanvasSettings] = useState<CanvasSettings | null>(null);
  const [keyframes, setKeyframes] = useState<Keyframe[]>([]);
  const [videoTracks, setVideoTracks] = useState<VideoTrackSettings[]>([]);
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);
  const [selectedRedactionId, setSelectedRedactionId] = useState<string | null>(null);
  const [selectedTextOverlayId, setSelectedTextOverlayId] = useState<string | null>(null);
  const [subtitleLanguage, setSubtitleLanguage] = useState<string | null>(null);
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>("karaoke");
  const [trimRange, setTrimRange] = useState({ start: 0, end: 0 });
  const [timelineSegments, setTimelineSegments] = useState<TimelineSegment[]>([]);
  const [selectedTimelineSegmentId, setSelectedTimelineSegmentId] = useState<string | null>(null);
  const [selectedTimelineSegmentIds, setSelectedTimelineSegmentIds] = useState<string[]>([]);
  const [timelineRangeSelection, setTimelineRangeSelection] =
    useState<TimelineRangeSelection | null>(null);
  const [timelineContextMenu, setTimelineContextMenu] = useState<TimelineContextMenu>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [scrubbingTimeline, setScrubbingTimeline] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [timelineViewDuration, setTimelineViewDuration] = useState(0);
  const [timelineZoom, setTimelineZoom] = useState(1);
  const [previewZoom, setPreviewZoom] = useState(1);
  const { quality: previewQuality, setQuality: setPreviewQuality } = usePreviewQuality();
  const [pendingMediaImport, setPendingMediaImport] =
    useState<PendingMediaImport | null>(null);
  const [pendingMusicGeneration, setPendingMusicGeneration] =
    useState<PendingMusicGeneration | null>(null);
  const [aiDialogOpen, setAiDialogOpen] = useState(false);
  const { updateStatus, installUpdate } = useAppUpdateStatus();

  const knownTimelineItemIdsRef = useRef<Set<string>>(new Set());

  const {
    allowUnload,
    flushState,
    hasUnsavedChanges,
    isReady: isEditorStateReady,
    isNewProject,
    lastAgentEdit,
    saveState,
    snapshot: editorSnapshot,
    undoLastAgentEdit
  } = useEditorPersistence({
    markers,
    setMarkers,
    brandState,
    setBrandState,
    redactions,
    setRedactions,
    shapeOverlays,
    setShapeOverlays,
    audioCleanup,
    setAudioCleanup,
    colorState,
    setColorState,
    translationState,
    setTranslationState,
    transcript,
    setTranscript,
    cursorSettings,
    setCursorSettings,
    canvasSettings,
    setCanvasSettings,
    keyframes,
    setKeyframes,
    videoTracks,
    setVideoTracks,
    activeBackgroundCategory,
    audioLevels,
    backgroundAudioIds,
    backgroundStyle,
    cameraBorderStyle,
    cameraContentTransform,
    cameraFrame,
    cameraPosition,
    cameraShape,
    cameraSize,
    customBackgroundImportId,
    importedMedia,
    knownTimelineItemIdsRef,
    layoutMode,
    masterVolume,
    pendingMediaImport,
    pendingMusicGeneration,
    onProjectCreated: (nextProjectId) => {
      setProjectId(nextProjectId);
      const url = new URL(window.location.href);
      url.searchParams.set("projectId", nextProjectId);
      window.history.replaceState(null, "", url);
    },
    pendingProjectName,
    project,
    projectId,
    previewQuality,
    previewZoom,
    screenAspectRatio,
    screenPosition,
    setActiveBackgroundCategory,
    setAudioLevels,
    setBackgroundAudioIds,
    setBackgroundStyle,
    setCameraBorderStyle,
    setCameraContentTransform,
    setCameraFrame,
    setCameraPosition,
    setCameraShape,
    setCameraSize,
    setCustomBackgroundImportId,
    setError,
    setExportMessage,
    setImportedMedia,
    setLayoutMode,
    setMasterVolume,
    setPendingMediaImport,
    setPendingMusicGeneration,
    setPreviewQuality,
    setPreviewZoom,
    setProject,
    setScreenAspectRatio,
    setScreenPosition,
    setSpeedEffects,
    setTransitions,
    setSubtitleLanguage,
    setSubtitleStyle,
    setSubtitles,
    setTextOverlays,
    setTimelineSegments,
    setTimelineZoom,
    setTrimRange,
    setVideoCornerStyle,
    setZoomEffects,
    speedEffects,
    transitions,
    subtitleLanguage,
    subtitleStyle,
    subtitles,
    textOverlays,
    timelineSegments,
    timelineZoom,
    trimRange,
    videoCornerStyle,
    zoomEffects
  });

  useEffect(() => {
    const customBackground = customBackgroundImportId
      ? importedMedia.find((item) => item.id === customBackgroundImportId)
      : null;
    setCustomBackgroundUrl(customBackground?.url ?? null);
  }, [customBackgroundImportId, importedMedia]);

  // Clip edits can invalidate a cut reference. Remove only stale transition
  // metadata; never move or trim the user's clips as background housekeeping.
  useEffect(() => {
    setTransitions((current) => {
      const next = sanitizeClipTransitions(timelineSegments, current);
      return next.length === current.length ? current : next;
    });
  }, [timelineSegments]);

  useEffect(() => {
    setSelectedTransitionId((current) =>
      current && transitions.some((transition) => transition.id === current) ? current : null
    );
  }, [transitions]);

  // Most editor paths still identify one primary clip. Keep the new range
  // selection in sync when an older single-selection path (paste, import,
  // undo, etc.) changes that primary id.
  useEffect(() => {
    if (!selectedTimelineSegmentId) {
      setSelectedTimelineSegmentIds([]);
      return;
    }
    setSelectedTimelineSegmentIds((current) => {
      if (current.includes(selectedTimelineSegmentId)) {
        return current;
      }
      setTimelineRangeSelection(null);
      return [selectedTimelineSegmentId];
    });
  }, [selectedTimelineSegmentId]);

  useEffect(() => {
    const availableIds = new Set(timelineSegments.map((segment) => segment.id));
    setSelectedTimelineSegmentIds((current) => {
      const next = current.filter((id) => availableIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [timelineSegments]);

  // ---------------------------------------------------------------------------
  // Derived data: media library, timeline clips, playback geometry.
  // ---------------------------------------------------------------------------

  // Keyframe animation: the camera and text as they look at the playhead.
  const [keyframeError, setKeyframeError] = useState<string | null>(null);
  const keyed = useKeyframeEditing({
    keyframes,
    currentTime,
    cameraFrame,
    setCameraFrame,
    textOverlays,
    updateTextOverlay,
    applyEdit: (operations) => applyPointerEdit(operations, setKeyframeError)
  });

  const {
    activeDuration,
    activeSubtitle,
    activeVideoClip,
    allMedia,
    audioSources,
    audioTimelineClips,
    audioTimelineTracks,
    cameraEditEnabled,
    cameraStyle,
    cameraVideoStyle,
    currentFrame,
    isProjectCompositionSelected,
    mediaById,
    mediaDurationById,
    playheadPercent,
    previewClassName,
    previewFrameStyle,
    previewItem,
    projectCamera,
    projectMedia,
    projectScreen,
    screenAspectEnabled,
    screenEditEnabled,
    screenStyle,
    selectedItem,
    selectedSubtitle,
    selectedTextOverlay,
    selectedSpeedEffect,
    selectedTimelineItemId,
    selectedZoomEffect,
    timelineDuration,
    timelineEditableItems,
    timelineRenderDuration,
    timelineVisible,
    totalFrames,
    videoTimelineClips,
    visibleMedia
  } = useEditorDerivedData({
    activePanel,
    backgroundStyle,
    cameraBorderStyle,
    cameraContentTransform,
    cameraFrame: keyed.animatedCameraFrame,
    cameraPosition,
    cameraShape,
    cameraSize,
    currentTime,
    customBackgroundUrl,
    duration,
    importedMedia,
    layoutMode,
    project,
    screenAspectRatio,
    screenMediaAspect,
    screenPosition,
    selectedItemId,
    selectedSubtitleId,
    selectedTextOverlayId,
    selectedTimelineSegmentId,
    selectedZoomId,
    selectedSpeedId,
    speedEffects,
    subtitles,
    textOverlays,
    timelineSegments,
    timelineViewDuration,
    videoCornerStyle,
    zoomEffects,
    zoomPreviewTime
  });

  /** Creates a text overlay where the panel's text tile was dropped on the
   * timeline. Animation is opt-in: new text starts with none. */
  function addTextOverlayAt(dropTime: number) {
    const start = clampNumber(dropTime, 0, Math.max(0, timelineDuration - 0.2));
    const nextOverlay: TextOverlay = {
      id: createId("text"),
      start,
      end: Math.max(start + 0.2, Math.min(timelineDuration, start + 3)),
      text: "Your text",
      x: 50,
      y: 50,
      size: 64,
      color: "#ffffff",
      fontFamily: "sans",
      opacity: 100,
      weight: 700,
      animation: "none"
    };
    setTextOverlays((current) => [...current, nextOverlay]);
    setSelectedTextOverlayId(nextOverlay.id);
    setActiveTool("text");
  }

  function updateTextOverlay(id: string, updates: Partial<TextOverlay>) {
    setTextOverlays((current) => current.map((overlay) => {
      if (overlay.id !== id) return overlay;
      const next = { ...overlay, ...updates };
      const start = clampNumber(next.start, 0, Math.max(0, timelineRenderDuration - 0.2));
      return {
        ...next,
        start,
        end: clampNumber(next.end, start + 0.2, Math.max(start + 0.2, timelineRenderDuration)),
        x: clampNumber(next.x, 0, 100),
        y: clampNumber(next.y, 0, 100),
        size: clampNumber(next.size, 12, 240),
        color: /^#[0-9a-f]{6}$/i.test(next.color) ? next.color : overlay.color
      };
    }));
  }

  // Shapes: arrows, boxes, highlights, steps, callouts and spotlights, kept on
  // the Text & shapes lane. Picking one deselects any text and vice versa.
  function addShape(kind: ShapeKind) {
    const defaults = shapeDefaults[kind];
    const start = clampNumber(currentTimeRef.current, 0, Math.max(0, timelineDuration - 0.2));
    const nudge = (shapeOverlays.length % 6) * 5;
    const left = kind === "arrow" ? 43 + nudge : Math.max(0, 50 - defaults.width / 2 - 6 + nudge);
    const top = kind === "arrow" ? 56 : Math.max(0, 50 - defaults.height / 2 - 4 + nudge);
    const shape: ShapeOverlay = {
      id: createId("shape"),
      kind,
      start,
      end: Math.max(start + 0.2, Math.min(timelineDuration, start + 4)),
      x: left,
      y: top,
      width: defaults.width,
      height: defaults.height,
      color: defaults.color,
      lineWidth: defaults.lineWidth,
      animation: kind === "arrow" || kind === "box" ? "draw" : kind === "step" ? "pop" : "none",
      ...(kind === "callout" ? { text: "Your note" } : {})
    };
    setShapeOverlays((current) => [...current, shape]);
    setSelectedShapeId(shape.id);
    setSelectedTextOverlayId(null);
    setActiveTool("text");
  }

  function updateShape(id: string, patch: Partial<ShapeOverlay>) {
    setShapeOverlays((current) => current.map((shape) => {
      if (shape.id !== id) return shape;
      const next = { ...shape, ...patch };
      const start = clampNumber(next.start, 0, Math.max(0, timelineRenderDuration - 0.1));
      return { ...next, start, end: clampNumber(next.end, start + 0.1, Math.max(start + 0.1, timelineRenderDuration)) };
    }));
  }

  function removeShape(id: string) {
    setShapeOverlays((current) => current.filter((shape) => shape.id !== id));
    setSelectedShapeId((current) => current === id ? null : current);
  }

  function selectShape(shape: ShapeOverlay) {
    setSelectedShapeId(shape.id);
    setSelectedTextOverlayId(null);
    setActiveTool("text");
  }

  useEffect(() => {
    if (selectedTextOverlayId) setSelectedShapeId(null);
  }, [selectedTextOverlayId]);

  function removeTextOverlay(id: string) {
    setTextOverlays((current) => current.filter((overlay) => overlay.id !== id));
    setSelectedTextOverlayId((current) => current === id ? null : current);
  }

  const {
    audioElsRef,
    beginPlaybackInteraction,
    cameraRef,
    currentTimeRef,
    endPlaybackInteraction,
    mainVideoRef,
    playingRef,
    scheduleTimelinePlaybackSync,
    seek,
    seekFrame,
    syncMediaToTime,
    togglePlayback
  } = useEditorPlayback({
    activeDuration,
    activeVideoClip,
    audioLevels,
    audioTimelineClips,
    currentTime,
    layoutMode,
    masterVolume,
    mediaById,
    playing,
    previewItem,
    projectCamera,
    setCurrentTime,
    setError,
    setPlaying,
    speedEffects,
    subtitles,
    timelineDuration,
    timelineSegments,
    totalFrames,
    zoomEffects
  });

  const {
    beginTimelineRulerPointer,
    beginTimelinePanelResize,
    bodyRef: timelineBodyRef,
    cancelTimelineRulerPointer,
    contractTimelineRulerDuration,
    endTimelinePanelResize,
    endTimelineRulerPointer,
    expandTimelineRulerDuration,
    getTimelineTimeFromClientX,
    moveTimelinePanelResize,
    moveTimelineRulerPointer,
    resetTimelinePanelHeight,
    resetTimelineRulerDuration,
    resetTimelineZoom,
    seekTimelinePointer,
    timelinePanelHeight,
    zoomTimelineWithWheel,
    zoomTimelineIn,
    zoomTimelineOut
  } = useTimelineViewport({
    beginPlaybackInteraction,
    contentDuration: timelineDuration,
    endPlaybackInteraction,
    renderDuration: timelineRenderDuration,
    seek,
    setScrubbingTimeline,
    setTimelineViewDuration,
    timelineZoom,
    setTimelineZoom
  });

  const {
    beginPanelResize,
    endPanelResize,
    movePanelResize,
    nudgePanelWidth,
    resetPanelWidth,
    workspaceRef,
    workspaceStyle
  } = useWorkspacePanelResize();

  const {
    importCustomBackground,
    importMedia,
    importMediaFromPaths,
    ingestImportedFiles,
    removeImportedMedia,
    selectTimelineItem,
    setAudioLevel,
    updateDuration,
    updateMediaDuration
  } = useEditorMediaActions({
    knownTimelineItemIdsRef,
    projectMedia,
    scheduleTimelinePlaybackSync,
    seek,
    setActivePanel,
    setActiveTool,
    setAudioLevels,
    setBackgroundAudioIds,
    setBackgroundStyle,
    customBackgroundImportId,
    setCustomBackgroundImportId,
    setCustomBackgroundUrl,
    setDuration,
    setError,
    setImportedMedia,
    setSelectedItemId,
    setSelectedTimelineSegmentId,
    setTimelineSegments,
    timelineSegments
  });

  const musicGeneration = useMusicGeneration({
    onGenerated: (result) =>
      void ingestImportedFiles([result], { backgroundAudio: true, selectFirst: false }),
    setError
  });

  const handledMediaImportIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!isEditorStateReady || !pendingMediaImport) return;
    if (handledMediaImportIdsRef.current.has(pendingMediaImport.requestId)) return;
    handledMediaImportIdsRef.current.add(pendingMediaImport.requestId);
    const request = pendingMediaImport;
    setPendingMediaImport(null);
    void importMediaFromPaths(request.paths, {
      addToTimeline: request.placement === "timeline",
      backgroundAudio: request.placement === "background-audio",
      customBackground: request.placement === "custom-background",
      selectFirst: request.placement === "media-bin",
      timelineStart: request.timelineStart
    }).catch((importError) => {
      setError(`AI media import failed: ${importError instanceof Error ? importError.message : String(importError)}`);
    });
  }, [isEditorStateReady, pendingMediaImport, importMediaFromPaths, setError]);

  const handledMusicGenerationIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!isEditorStateReady || !pendingMusicGeneration) return;
    if (handledMusicGenerationIdsRef.current.has(pendingMusicGeneration.requestId)) return;
    handledMusicGenerationIdsRef.current.add(pendingMusicGeneration.requestId);
    const request = pendingMusicGeneration;
    setPendingMusicGeneration(null);
    void musicGeneration.generate({
      engine: request.engine,
      prompt: request.prompt,
      lyrics: request.lyrics,
      durationSeconds: 30,
      inferSteps: 60,
      guidanceScale: 15,
      seed: null
    });
  }, [isEditorStateReady, pendingMusicGeneration, musicGeneration]);

  const assistantEngine = useAssistantEngine(activeTool === "assistant" || activeTool === "subtitles");
  const geminiChat = useAssistantChat({
    projectId: project?.id ?? null,
    engine: assistantEngine.engine
  });
  const chatArchive = useChatArchive(project?.id ?? null);
  // A reopened chat may belong to another engine: switch first, then restore
  // once that engine's chat state is in place.
  const [pendingChatRestore, setPendingChatRestore] = useState<ArchivedChat | null>(null);
  useEffect(() => {
    if (!pendingChatRestore || pendingChatRestore.engine !== assistantEngine.engine) return;
    setPendingChatRestore(null);
    void geminiChat.restore(pendingChatRestore.messages);
  }, [assistantEngine.engine, geminiChat, pendingChatRestore]);

  function startNewAssistantChat() {
    chatArchive.archive(assistantEngine.engine, geminiChat.messages);
    void geminiChat.reset();
  }

  function openAssistantChat(id: string) {
    const chosen = chatArchive.open(id, assistantEngine.engine, geminiChat.messages);
    if (!chosen) return;
    void geminiChat.reset();
    if (chosen.engine !== assistantEngine.engine) assistantEngine.setEngine(chosen.engine);
    setPendingChatRestore(chosen);
  }

  const editorExport = useEditorExport({
    canvasShape: canvasSettings?.shape ?? "wide",
    subtitleLanguage: translationState.shown,
    allMedia,
    audioLevels,
    backgroundAudioIds,
    masterVolume,
    project,
    projectScreen,
    rangeSelection: timelineRangeSelection,
    selectedItem,
    setError,
    setExportMessage,
    speedEffects,
    subtitles,
    textOverlays,
    timelineDuration,
    timelineSegments,
    trimRange,
    hasVideoTimeline: timelineSegments.some((segment) => segment.track === "video"),
    beforeExport: flushState
  });
  const { canExport, exporting, openExportDialog } = editorExport;

  const {
    beginCameraLayoutDrag,
    beginScreenLayoutDrag,
    resetCameraContentTransform,
    selectCameraPosition,
    selectCameraSize,
    snapOverlay,
    updateCameraContentTransform
  } = usePreviewLayoutControls({
    cameraEditEnabled,
    cameraFrame: keyed.animatedCameraFrame,
    screenEditEnabled,
    screenPosition,
    setCameraContentTransform,
    setCameraFrame: keyed.setCameraFrameKeyed,
    setCameraPosition,
    setCameraSize,
    setScreenPosition
  });

  // Everything the timeline does — editing (commit/undo/split/delete), effect
  // regions, subtitle transcription, pointer drags, clipboard, and keyboard
  // shortcuts — is assembled by one controller facade.
  const {
    addSpeedEffect,
    addSubtitle,
    addZoomEffect,
    beginSpeedClipDrag,
    beginSubtitleClipDrag,
    beginTextOverlayClipDrag,
    beginTimelineClipMove,
    beginTimelineClipTrim,
    beginTimelineScrub,
    beginZoomClipDrag,
    commitTimelineSegments,
    deleteSelectedTimelineSegment,
    deleteTimelineSegment,
    endTimelineScrub,
    cancelTranscription,
    generateSubtitles,
    providerKeys,
    refreshProviderKeys,
    sttProvider,
    sttActivityRanges,
    updateProviderSettings,
    handleTimelineDragOver,
    handleTimelineDrop,
    moveTimelineScrub,
    openTimelineContextMenu,
    redoTimelineEdit,
    removeSpeedEffect,
    removeZoomEffect,
    splitTimelineSegment,
    sttDownloadProgress,
    sttStatus,
    undoTimelineEdit,
    updateSpeedEffect,
    updateSubtitle,
    updateZoomEffect
  } = useTimelineController({
    onNewSubtitles: () => {
      setTranscript(null);
      setTranslationState({ translations: [], shown: null });
    },
    onTimelineHistoryStep: handleTimelineHistoryStep,
    addMarker: addMarkerAtPlayhead,
    jumpMarker,
    deleteSelectedExtra: () => {
      if (activeTool === "text" && selectedShapeId) {
        removeShape(selectedShapeId);
        return true;
      }
      if (activeTool === "hide" && selectedRedactionId) {
        removeRedaction(selectedRedactionId);
        return true;
      }
      return false;
    },
    activeDuration,
    activeTool,
    applyTimelineClipSelection,
    allMedia,
    audioElsRef,
    audioLevels,
    audioSources,
    audioTimelineClips,
    backgroundAudioIds,
    videoTimelineClips,
    beginPlaybackInteraction,
    currentTime,
    currentTimeRef,
    endPlaybackInteraction,
    getTimelineTimeFromClientX,
    isEditorStateReady,
    knownTimelineItemIdsRef,
    mediaById,
    mediaDurationById,
    onDropNewTextOverlay: addTextOverlayAt,
    openExportDialog,
    playingRef,
    scheduleTimelinePlaybackSync,
    seek,
    seekTimelinePointer,
    selectedItemId,
    selectedSpeedId,
    selectedSubtitleId,
    selectedTextOverlayId,
    selectedTimelineItemId,
    selectedTimelineSegmentId,
    selectedTimelineSegmentIds,
    selectedZoomId,
    setActiveTool,
    setError,
    setExportMessage,
    setScrubbingTimeline,
    setSelectedItemId,
    setSelectedSpeedId,
    setSelectedSubtitleId,
    setSelectedTextOverlayId,
    setSelectedTimelineSegmentId,
    setSelectedTimelineSegmentIds,
    setSelectedZoomId,
    setSpeedEffects,
    setSubtitleLanguage,
    setSubtitles,
    setTextOverlays,
    setTimelineContextMenu,
    setTimelineRangeSelection,
    setTimelineSegments,
    setTimelineViewDuration,
    setTrimRange,
    setZoomEffects,
    speedEffects,
    subtitles,
    syncMediaToTime,
    textOverlays,
    timelineBodyRef,
    timelineDuration,
    timelineRangeSelection,
    timelineEditableItems,
    timelineRenderDuration,
    timelineSegments,
    togglePlayback: () => void togglePlayback(),
    updateMediaDuration,
    updateTextOverlay,
    zoomEffects
  });

  // Clean up applies its cuts to every timed part of the edit. The timeline's
  // undo stack only stores clips, so each cut also remembers the subtitles,
  // overlays and effects on both sides and puts them back on undo and redo.
  // Whole-project edits (Clean up, brand kit) store the rest of the project
  // beside the clips, so undo and redo bring both back together.
  // Keyed by the clips' ids and starts, not the array: timeline housekeeping
  // (duration probes, syncing) swaps in new arrays after an edit.
  // One timeline state can sit at both ends of two edits (after one, before
  // the next), so each state keeps an entry per edit id.
  const editHistoryRef = useRef(new Map<string, Map<string, SnapshotAuxState>>());
  function rememberEdit(segments: TimelineSegment[], entry: { id: string; aux: SnapshotAuxState }) {
    const history = editHistoryRef.current;
    const key = getSegmentsKey(segments);
    const entries = history.get(key) ?? new Map<string, SnapshotAuxState>();
    entries.set(entry.id, entry.aux);
    history.delete(key);
    history.set(key, entries);
    while (history.size > 200) history.delete(history.keys().next().value as string);
  }
  // Edits that leave the clips alone (keyframes, cursor, canvas, track
  // settings) still get their own undo step.
  const auxHistoryRef = useRef(createAuxHistory<SnapshotAuxState>());
  const editorSnapshotRef = useRef(editorSnapshot);
  editorSnapshotRef.current = editorSnapshot;

  function commitSnapshotEdit(next: EditorStateSnapshot) {
    const current = editorSnapshotRef.current;
    const id = createId("edit");
    const before = auxFromSnapshot(current);
    const after = auxFromSnapshot(next);
    if (!areTimelineSegmentsEqual(current.timelineSegments, next.timelineSegments)) {
      rememberEdit(next.timelineSegments, { id, aux: after });
      commitTimelineSegments((segments) => {
        rememberEdit(segments, { id, aux: before });
        return next.timelineSegments;
      });
    } else {
      const updater = auxHistoryRef.current.record<TimelineSegment>(before, after);
      if (updater) commitTimelineSegments(updater, { keepEqual: true });
    }
    restoreSnapshotAux(after);
    setBrandState((state) => ({ ...state, watermark: next.watermark ?? null }));
  }

  const cleanup = useEditorCleanup({
    projectId,
    active: activeTool === "cleanup",
    subtitles,
    timelineSegments,
    audioLevels,
    backgroundAudioIds,
    onApply: (cuts) => commitSnapshotEdit(applyCleanupCuts(editorSnapshotRef.current, cuts).state),
    onUndo: () => undoTimelineEdit()
  });

  function restoreSnapshotAux(aux: SnapshotAuxState) {
    setSubtitles(aux.subtitles);
    setTextOverlays(aux.textOverlays);
    setZoomEffects(aux.zoomEffects);
    setSpeedEffects(aux.speedEffects);
    setTransitions(aux.transitions);
    setTrimRange(aux.trimRange);
    setMarkers(aux.markers);
    setRedactions(aux.redactions);
    setShapeOverlays(aux.shapeOverlays);
    setAudioCleanup(aux.audioCleanup);
    setColorState(aux.colorState);
    setTranslationState(aux.translationState);
    setTranscript(aux.transcript);
    setCursorSettings(aux.cursorSettings);
    setCanvasSettings(aux.canvasSettings);
    setKeyframes(aux.keyframes);
    setVideoTracks(aux.videoTracks);
    setBrandState((current) => ({ ...current, ...aux.brand }));
  }

  function handleTimelineHistoryStep(from: TimelineSegment[], to: TimelineSegment[]) {
    const auxOnly = auxHistoryRef.current.step(from, to, auxFromSnapshot(editorSnapshotRef.current));
    if (auxOnly) {
      restoreSnapshotAux(auxOnly);
      return;
    }
    const fromKey = getSegmentsKey(from);
    const toKey = getSegmentsKey(to);
    // Same clips and starts (say, a trimmed end): nothing to bring back.
    if (fromKey === toKey) return;
    const left = editHistoryRef.current.get(fromKey);
    const right = editHistoryRef.current.get(toKey);
    if (!left || !right) return;
    const shared = [...right.keys()].reverse().find((id) => left.has(id));
    if (shared) restoreSnapshotAux(right.get(shared)!);
  }

  // Brand kit: the kit lives in app settings; these add its parts to the project.
  const brandKit = useBrandKit();
  const brandPartState = useMemo(() => getBrandPartState(editorSnapshot), [editorSnapshot]);
  const watermarkUrl = brandState.watermark
    ? importedMedia.find((item) => item.id === brandState.watermark?.importId)?.url ?? null
    : null;

  async function addBrandParts(parts: BrandKitPart[]): Promise<BrandKitPart[]> {
    const kit = await window.openVideoCraft.brandKit.get();
    const kinds: BrandKitFileKind[] = [];
    if (parts.includes("watermark") && kit.logo) kinds.push("logo");
    if (parts.includes("intro") && kit.intro) kinds.push("intro");
    if (parts.includes("outro") && kit.outro) kinds.push("outro");
    const files = kinds.length > 0 ? await window.openVideoCraft.brandKit.importFiles(kinds) : {};
    const imported = Object.values(files).filter((file) => file !== undefined);
    if (imported.length > 0) await ingestImportedFiles(imported, { selectFirst: false });
    const clip = (kind: "intro" | "outro") => {
      const file = files[kind];
      const duration = kit[kind]?.duration;
      return file && duration ? { importId: file.id, duration } : null;
    };
    const result = addBrandKitParts(editorSnapshotRef.current, {
      color: kit.color,
      font: kit.font,
      watermark: kit.watermark,
      lowerThird: kit.lowerThird,
      logoImportId: files.logo?.id ?? null,
      intro: clip("intro"),
      outro: clip("outro")
    }, parts);
    commitSnapshotEdit(result.state);
    return result.added;
  }

  function removeBrandPart(part: BrandKitPart) {
    commitSnapshotEdit(removeBrandKitPart(editorSnapshotRef.current, part));
  }

  function setBrandPart(part: BrandKitPart, on: boolean) {
    if (!on) {
      removeBrandPart(part);
      return;
    }
    void addBrandParts([part]).then((added) => {
      if (!added.includes(part)) setError(describeMissingBrandPart(part));
    }).catch((brandError) => setError(`Brand kit: ${brandError instanceof Error ? brandError.message : String(brandError)}`));
  }

  function updateWatermark(patch: Partial<Watermark>) {
    setBrandState((current) => current.watermark ? { ...current, watermark: { ...current.watermark, ...patch } } : current);
    const { corner, opacity, size } = patch;
    void brandKit.update({ watermark: { corner, opacity, size } });
  }

  function updateLowerThird(patch: Partial<LowerThird>) {
    setBrandState((current) => current.lowerThird ? { ...current, lowerThird: { ...current.lowerThird, ...patch } } : current);
  }

  function setBrandColor(color: string) {
    setBrandState((current) => current.lowerThird ? { ...current, lowerThird: { ...current.lowerThird, color } } : current);
    void brandKit.update({ color });
  }

  const timelineEnd = useMemo(
    () => timelineSegments.reduce((maximum, segment) => Math.max(maximum, segment.end), 0),
    [timelineSegments]
  );

  // Right-click a clip with sound: clean up just that clip.
  const contextSegment = timelineContextMenu?.segmentId
    ? timelineSegments.find((segment) => segment.id === timelineContextMenu.segmentId) ?? null
    : null;
  const contextItem = contextSegment ? importedMedia.find((item) => item.id === contextSegment.itemId) : undefined;
  const contextMenuCleanup = contextSegment &&
    (contextSegment.track === "audio" || contextItem?.kind === "video")
    ? {
      noise: Boolean(contextSegment.cleanup?.noise),
      loudness: Boolean(contextSegment.cleanup?.loudness),
      onToggle: (kind: "noise" | "loudness") => {
        commitTimelineSegments((segments) => segments.map((segment) => {
          if (segment.id !== contextSegment.id) return segment;
          const cleanup = { ...segment.cleanup, [kind]: !segment.cleanup?.[kind] };
          const kept = Object.fromEntries(Object.entries(cleanup).filter(([, on]) => on));
          const { cleanup: _old, ...rest } = segment;
          return Object.keys(kept).length > 0 ? { ...rest, cleanup: kept } : rest;
        }));
        setTimelineContextMenu(null);
      }
    }
    : null;

  // Colour and looks (Style tool). A clip's own colour wins over the whole video's.
  const [colorScope, setColorScope] = useState<"clip" | "video">("video");
  const [colorCompare, setColorCompare] = useState(false);
  const [colorBusy, setColorBusy] = useState<"lut" | "auto" | null>(null);
  const [colorError, setColorError] = useState<string | null>(null);
  const [lutCache, setLutCache] = useState<ReadonlyMap<string, CubeLut>>(new Map());
  const isPictureClip = (segment: TimelineSegment | null | undefined): segment is TimelineSegment =>
    Boolean(segment && segment.track === "video" && importedMedia.find((item) => item.id === segment.itemId)?.kind !== "image");
  const playingVideoSegment = timelineSegments.find((segment) =>
    segment.track === "video" && currentTime >= segment.start && currentTime < segment.end) ?? null;
  const selectedVideoSegment = timelineSegments.find((segment) => segment.id === selectedTimelineSegmentId) ?? null;
  const colorTarget = isPictureClip(selectedVideoSegment) ? selectedVideoSegment
    : isPictureClip(playingVideoSegment) ? playingVideoSegment : null;
  const effectiveScope = colorScope === "clip" && colorTarget ? "clip" : "video";
  const colorSettings = (effectiveScope === "clip" ? colorTarget?.color ?? colorState.color : colorState.color) ?? neutralColor;
  function changeColor(patch: Partial<ColorSettings>) {
    setColorError(null);
    if (effectiveScope === "clip" && colorTarget) {
      setTimelineSegments((segments) => segments.map((segment) =>
        segment.id === colorTarget.id ? { ...segment, color: { ...neutralColor, ...(segment.color ?? colorState.color), ...patch } } : segment));
    } else {
      setColorState((current) => {
        const color = { ...neutralColor, ...current.color, ...patch };
        return { ...current, color: isNeutralColor(color) ? null : color };
      });
    }
  }
  const previewColorSettings = isPictureClip(playingVideoSegment) ? getEffectiveColor(colorState.color, playingVideoSegment) : null;
  const neededLut = previewColorSettings?.lut ?? null;
  useEffect(() => {
    const lut = neededLut ? colorState.luts.find((item) => item.id === neededLut) : null;
    if (!lut || !projectId || lutCache.has(lut.id)) return;
    let cancelled = false;
    window.openVideoCraft.editor.readLut({ projectId, relativePath: lut.relativePath })
      .then((text) => {
        if (!cancelled) setLutCache((current) => new Map(current).set(lut.id, parseCubeLut(text)));
      })
      .catch((error: unknown) => { if (!cancelled) setColorError(`Couldn't read the LUT: ${error instanceof Error ? error.message : String(error)}`); });
    return () => { cancelled = true; };
  }, [neededLut, colorState.luts, projectId, lutCache]);
  const screenColor = useMemo<PreviewColor | null>(() => {
    const comparing = colorCompare && activeTool === "style";
    if (!previewColorSettings && !comparing) return null;
    const lookId = getColorLookId(previewColorSettings);
    const lutName = previewColorSettings?.lut ? colorState.luts.find((lut) => lut.id === previewColorSettings.lut)?.name : null;
    return {
      stages: previewColorSettings ? getColorStages(previewColorSettings) : null,
      lut: previewColorSettings?.lut ? lutCache.get(previewColorSettings.lut) ?? null : null,
      compare: comparing,
      afterLabel: lutName ?? (lookId ? colorLooks.find((look) => look.id === lookId)!.label : "Custom")
    };
  }, [previewColorSettings, colorCompare, activeTool, colorState.luts, lutCache]);
  async function importColorLut() {
    if (!projectId) return;
    setColorBusy("lut");
    setColorError(null);
    try {
      const lut = await window.openVideoCraft.editor.importLut(projectId);
      if (lut) {
        setColorState((current) => ({ ...current, luts: [...current.luts, lut] }));
        changeColor({ lut: lut.id });
      }
    } catch (error) {
      setColorError(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error));
    } finally {
      setColorBusy(null);
    }
  }
  function autoFixColor() {
    const video = mainVideoRef.current;
    if (!video || video.videoWidth <= 0) {
      setColorError("Play or pause on a video clip first, so Auto fix can look at it.");
      return;
    }
    // The average colour of the untouched frame.
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 36;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    try {
      context?.drawImage(video, 0, 0, 64, 36);
      const pixels = context?.getImageData(0, 0, 64, 36).data;
      if (!pixels) return;
      let r = 0, g = 0, b = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        r += pixels[index];
        g += pixels[index + 1];
        b += pixels[index + 2];
      }
      const count = pixels.length / 4 * 255;
      changeColor(getAutoFix({ r: r / count, g: g / count, b: b / count }));
    } catch {
      setColorError("Auto fix couldn't read this video's picture.");
    }
  }

  // Edit by transcript: words keep their recording time, so cut sentences can come back.
  const transcriptSource = useMemo(
    () => transcript ?? createTranscript(subtitles, timelineSegments),
    [transcript, subtitles, timelineSegments]
  );
  const transcriptSentences = useMemo(
    () => transcriptSource ? getTranscriptView(transcriptSource, timelineSegments) : [],
    [transcriptSource, timelineSegments]
  );
  const transcriptCutSeconds = transcriptSource ? getTranscriptCutSeconds(transcriptSource, timelineSegments) : 0;
  function applyTranscriptEdit(operation: EditorEditOperation) {
    try {
      const result = applyEditorOperations(editorSnapshotRef.current, [operation]);
      commitSnapshotEdit(result.state);
      if (result.warnings.length > 0) setExportMessage(result.warnings.join(" "));
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  }

  // Cursor tool: the pointer, clicks and shortcuts recorded beside the screen.
  const [pointerRecording, setPointerRecording] = useState<PointerRecording | null>(null);
  const [pointerLoading, setPointerLoading] = useState(true);
  const [cursorError, setCursorError] = useState<string | null>(null);
  const pointerProjectId = project?.id ?? null;
  useEffect(() => {
    if (!pointerProjectId) return;
    let cancelled = false;
    setPointerLoading(true);
    void window.openVideoCraft.editor.getPointerRecording(pointerProjectId)
      .catch(() => null)
      .then((recording) => {
        if (cancelled) return;
        setPointerRecording(recording);
        setPointerLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pointerProjectId]);
  const cursor = cursorSettings ?? defaultCursorSettings;
  const screenItemId = pointerProjectId ? getScreenItemId(pointerProjectId) : null;
  const timelineClicks = useMemo(
    () => (pointerRecording?.capturedClicks && screenItemId ? getTimelineClicks(timelineSegments, pointerRecording, screenItemId) : []),
    [pointerRecording, screenItemId, timelineSegments]
  );
  const timelineShortcuts = useMemo(
    () => (pointerRecording?.capturedShortcuts && screenItemId ? getTimelineShortcuts(timelineSegments, pointerRecording, screenItemId) : []),
    [pointerRecording, screenItemId, timelineSegments]
  );
  const shortcutPills = useMemo(
    () => (cursor.showShortcuts ? timelineShortcuts.map(getShortcutPill) : []),
    [cursor.showShortcuts, timelineShortcuts]
  );
  const clickZooms = useMemo(
    () => zoomEffects.filter((zoom) => zoom.id.startsWith(clickZoomPrefix)).sort((a, b) => a.start - b.start),
    [zoomEffects]
  );

  /** Applies an edit that may need the recorded pointer; problems and warnings go to `report`. */
  function applyPointerEdit(operations: EditorEditOperation[], report: (message: string | null) => void) {
    try {
      const pointer = pointerRecording && screenItemId ? { recording: pointerRecording, itemId: screenItemId } : undefined;
      const result = applyEditorOperations(editorSnapshotRef.current, operations, { pointer });
      commitSnapshotEdit(result.state);
      report(result.warnings.length > 0 ? result.warnings.join(" ") : null);
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
    }
  }
  const applyCursorEdit = (operations: EditorEditOperation[]) => applyPointerEdit(operations, setCursorError);

  // Several video tracks: clips on Video 2 and up, drawn over Video 1.
  const [trackError, setTrackError] = useState<string | null>(null);
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);
  const overlayLanes = useMemo(() => getOverlayLanes({ timelineSegments, videoTracks }), [timelineSegments, videoTracks]);
  const overlaySegments = useMemo(() => timelineSegments.filter((segment) => segment.track === "overlay"), [timelineSegments]);
  const trackFlags = (lane: number) => videoTracks.find((track) => track.lane === lane) ?? { lane };
  const overlayKind = (segment: TimelineSegment): "video" | "image" => (mediaById.get(segment.itemId)?.kind === "image" ? "image" : "video");
  const overlayName = (segment: TimelineSegment) => mediaById.get(segment.itemId)?.name ?? "Clip";
  /** Applies track operations as one undoable edit; `follow` can add more once the first ones ran. */
  function applyTrackEdit(operations: EditorEditOperation[], follow?: (state: EditorStateSnapshot) => EditorEditOperation[]) {
    try {
      let result = applyEditorOperations(editorSnapshotRef.current, operations);
      const more = follow?.(result.state) ?? [];
      if (more.length > 0) result = applyEditorOperations(result.state, more);
      commitSnapshotEdit(result.state);
      setTrackError(null);
      return result.state;
    } catch (error) {
      setTrackError(error instanceof Error ? error.message : String(error));
      return null;
    }
  }
  function selectOverlay(id: string) {
    setSelectedOverlayId(id);
    setActiveTool("layout");
  }
  function addOverlayClip(item: EditorMediaItem, time: number, target: "new" | number) {
    if (item.kind === "audio" || item.track === "camera") {
      setTrackError("Only videos and images go on video tracks; the camera is placed by Layout.");
      setActiveTool("layout");
      return;
    }
    const before = new Set(editorSnapshotRef.current.timelineSegments.map((segment) => segment.id));
    const lane = target === "new" ? (overlayLanes.length > 0 ? Math.max(...overlayLanes) + 1 : 0) : target;
    const known = mediaDurationById.get(item.id) ?? item.duration ?? null;
    const start = Math.round(Math.max(0, time) * 100) / 100;
    const end = item.kind === "image" ? start + 5 : known && known > 0 ? start + known : undefined;
    const state = applyTrackEdit([
      ...(target === "new" ? [{ type: "add_video_track" } as const] : []),
      { type: "move_clip_to_track", itemId: item.id, track: lane + 2, start, ...(end !== undefined ? { end } : {}) }
    ], (next) => {
      const added = next.timelineSegments.find((segment) => !before.has(segment.id));
      return added && item.kind === "image" ? [{ type: "set_clip_placement", segmentId: added.id, fit: "contain", shape: "square" }] : [];
    });
    const added = state?.timelineSegments.find((segment) => !before.has(segment.id));
    if (added) selectOverlay(added.id);
    else setActiveTool("layout");
  }
  function handleTimelineBodyDrop(event: ReactDragEvent<HTMLDivElement>) {
    const target = (event.target as HTMLElement | null)?.closest?.("[data-overlay-drop]")?.getAttribute("data-overlay-drop");
    const itemId = event.dataTransfer.getData(mediaDragType);
    const item = itemId ? mediaById.get(itemId) : undefined;
    const time = getTimelineTimeFromClientX(event.clientX);
    if (target != null && item && time !== null) {
      event.preventDefault();
      addOverlayClip(item, time, target === "new" ? "new" : Number(target));
      return;
    }
    handleTimelineDrop(event);
  }
  const previewOverlayClips = useMemo(() => overlaySegments
    .filter((segment) => !videoTracks.some((track) => track.lane === segment.lane && track.hidden))
    .flatMap((segment) => {
      const item = mediaById.get(segment.itemId);
      if (!item || item.kind === "audio") return [];
      const kind = item.kind === "image" ? "image" as const : "video" as const;
      return [{
        id: segment.id, url: item.url, kind, lane: segment.lane, start: segment.start, end: segment.end,
        sourceStart: segment.sourceStart, placement: segment.placement ?? createClipPlacement(kind)
      }];
    }), [overlaySegments, videoTracks, mediaById]);
  const selectedOverlay = overlaySegments.find((segment) => segment.id === selectedOverlayId) ?? null;

  // Animate: the layers that can take keyframes, and the one picked in the panel.
  const animateTargets = useMemo(() => [
    ...(projectCamera ? [{ id: "camera" as KeyframeTarget, label: "Camera" }] : []),
    ...textOverlays.map((overlay) => ({
      id: `text:${overlay.id}` as KeyframeTarget,
      label: overlay.text.trim().slice(0, 28) || "Text"
    }))
  ], [projectCamera, textOverlays]);
  const [animateTargetChoice, setAnimateTargetChoice] = useState<KeyframeTarget | null>(null);
  const animateTarget = animateTargets.find((item) => item.id === animateTargetChoice)?.id
    ?? (selectedTextOverlayId ? animateTargets.find((item) => item.id === `text:${selectedTextOverlayId}`)?.id : undefined)
    ?? animateTargets[0]?.id
    ?? null;

  // Vertical and square: the canvas shape and that shape's own layout.
  const canvas = canvasSettings ?? defaultCanvasSettings;
  const canvasLayout = getCanvasLayout(canvas, canvas.shape);
  const [canvasError, setCanvasError] = useState<string | null>(null);
  const [safeAreas, setSafeAreas] = useState(() => localStorage.getItem("ovc.editor.safeAreas") === "1");
  useEffect(() => {
    localStorage.setItem("ovc.editor.safeAreas", safeAreas ? "1" : "0");
  }, [safeAreas]);
  const applyCanvasEdit = (operations: EditorEditOperation[]) => applyPointerEdit(operations, setCanvasError);
  /** Keeps the current framing at the playhead as a point; the first one also pins the start. */
  function addFramingPoint() {
    if (!canvasLayout || canvas.shape === "wide") return;
    const time = Math.round(currentTime * 100) / 100;
    const share = getFramingWindow(canvas.shape);
    const x = Math.round((getFramingOffsetAt(canvasLayout, canvas.shape, time) + share / 2) * 1000) / 10;
    const points = canvasLayout.points.length > 0
      ? [...canvasLayout.points.filter((point) => Math.abs(point.time - time) >= 0.25), { time, x }]
      : time > 0.25 ? [{ time: 0, x }, { time, x }] : [{ time, x }];
    applyCanvasEdit([{ type: "set_screen_crop", shape: canvas.shape, points }]);
  }
  /** A drag in the preview: moves the crop, or the point at the playhead (adding one if none is near). */
  function frameCanvas(x: number, done: boolean) {
    if (!done || !canvasLayout || canvas.shape === "wide") return;
    if (canvasLayout.points.length === 0) {
      applyCanvasEdit([{ type: "set_screen_crop", shape: canvas.shape, x }]);
      return;
    }
    const time = Math.round(currentTime * 100) / 100;
    const points = [...canvasLayout.points.filter((point) => Math.abs(point.time - time) >= 0.25), { time, x }];
    applyCanvasEdit([{ type: "set_screen_crop", shape: canvas.shape, points }]);
  }

  // Translated subtitles: the AI engine picked in the AI tool writes them with translate_subtitles.
  const [translating, setTranslating] = useState<{ language: string; name: string } | null>(null);
  const [translationError, setTranslationError] = useState<string | null>(null);
  const translationsRef = useRef(translationState.translations);
  translationsRef.current = translationState.translations;
  const originalLanguage = useMemo(() => {
    const raw = subtitleLanguage?.trim() || null;
    if (!raw) return { code: null, name: "Original" };
    const lower = raw.toLowerCase();
    const match = translationLanguages.find((language) => language.code === lower.split("-")[0] || language.name.toLowerCase() === lower);
    return { code: match?.code ?? (isLanguageCode(lower) ? lower : null), name: match?.name ?? raw.charAt(0).toUpperCase() + raw.slice(1) };
  }, [subtitleLanguage]);
  const shownSubtitles = useMemo(
    () => getSubtitlesInLanguage(subtitles, translationState.translations, translationState.shown),
    [subtitles, translationState]
  );
  const shownActiveSubtitle = translationState.shown ? findActiveSubtitleAtTime(shownSubtitles, currentTime) : activeSubtitle;
  async function askAssistant(target: { language: string; name: string }, message: string) {
    if (geminiChat.sending) {
      setTranslationError("The AI assistant is busy with another request; try again when it finishes.");
      return false;
    }
    setTranslationError(null);
    setTranslating(target);
    try {
      await geminiChat.send(message);
    } finally {
      setTranslating(null);
    }
    return true;
  }
  async function translateSubtitlesInto(language: { code: string; name: string }) {
    const sent = await askAssistant({ language: language.code, name: language.name }, [
      `Translate all ${subtitles.length} subtitles into ${language.name} with translate_subtitles (language "${language.code}", name "${language.name}").`,
      "Translate every line of editorState.subtitles, keep each line's id, don't merge or split lines, and keep each line under 42 characters where you can.",
      "Send at most 200 lines per call. Don't change anything else."
    ].join(" "));
    if (!sent) return;
    // The edit arrives as a saved revision just after the reply.
    window.setTimeout(() => {
      const added = translationsRef.current.find((item) => item.language === language.code);
      if (!added) {
        setTranslationError(`${assistantEngineInfo[assistantEngine.engine].name} didn't add ${language.name} subtitles. Open the AI tool to see its reply.`);
      } else {
        setTranslationState((current) => ({ ...current, shown: language.code }));
      }
    }, 1200);
  }
  async function shortenTranslatedLines(language: string, ids: string[]) {
    const translation = translationState.translations.find((item) => item.language === language);
    if (!translation) return;
    await askAssistant({ language, name: translation.name }, [
      `These ${translation.name} subtitle lines are over 42 characters: ${ids.map((id) => JSON.stringify(id)).join(", ")}.`,
      `Shorten each one with translate_subtitles (language "${language}") so it fits in 42 characters, keeping the meaning and the id. Don't change any other line.`
    ].join(" "));
  }

  // Right-click a video clip: copy its colour, paste it onto others.
  const [copiedColor, setCopiedColor] = useState<ColorSettings | null>(null);
  const setClipColor = (ids: ReadonlySet<string>, color: ColorSettings | null) => {
    setTimelineSegments((segments) => segments.map((segment) => {
      if (!ids.has(segment.id)) return segment;
      const { color: _old, ...rest } = segment;
      return color ? { ...rest, color } : rest;
    }));
    setTimelineContextMenu(null);
  };
  const contextMenuColor = isPictureClip(contextSegment) ? {
    canPaste: copiedColor !== null,
    hasOwnColor: Boolean(contextSegment.color),
    onCopy: () => {
      setCopiedColor(getEffectiveColor(colorState.color, contextSegment) ?? neutralColor);
      setTimelineContextMenu(null);
    },
    onPaste: () => copiedColor && setClipColor(new Set([contextSegment.id]), copiedColor),
    onPasteAll: () => copiedColor && setClipColor(new Set(timelineSegments.filter(isPictureClip).map((segment) => segment.id)), copiedColor),
    onReset: () => setClipColor(new Set([contextSegment.id]), null)
  } : null;

  // Clean up audio (Audio tool): applied on export; Before / After plays a rendered sample.
  const voiceCleanup = useMemo(() => ({ ...defaultVoiceCleanup, ...audioCleanup.voice }), [audioCleanup.voice]);
  const musicDucking = useMemo(() => ({ ...defaultMusicDucking, ...audioCleanup.ducking }), [audioCleanup.ducking]);
  const pauseForListening = useCallback(() => {
    if (playingRef.current) void togglePlayback();
  }, [playingRef, togglePlayback]);
  const cleanupListen = useCleanupPreview({
    projectId,
    active: activeTool === "audio",
    currentTime,
    timelineSegments,
    audioLevels,
    masterVolume,
    backgroundAudioIds,
    voiceCleanup,
    musicDucking,
    onBeforePlay: pauseForListening
  });

  // Hide tool: boxes over private info. A followed box is tracked in the main
  // process again whenever it moves, a moment after the change settles.
  const [followingRedactionIds, setFollowingRedactionIds] = useState<ReadonlySet<string>>(new Set());
  const [followError, setFollowError] = useState<string | null>(null);
  const redactionsRef = useRef(redactions);
  redactionsRef.current = redactions;
  const timelineSegmentsRef = useRef(timelineSegments);
  timelineSegmentsRef.current = timelineSegments;
  const followTimersRef = useRef(new Map<string, number>());
  const redactionGeometry = (redaction: Redaction) =>
    JSON.stringify([redaction.x, redaction.y, redaction.width, redaction.height, redaction.start, redaction.end]);

  function addRedaction() {
    const end = Math.max(timelineEnd, 0.5);
    const start = Math.min(Math.max(0, currentTimeRef.current), Math.max(0, end - 0.5));
    const redaction: Redaction = {
      id: createId("hide"),
      label: "",
      start,
      end: Math.min(end, start + 5),
      x: 35,
      y: 45,
      width: 30,
      height: 10,
      style: "blur",
      strength: 60,
      follow: false,
      track: null,
      enabled: true
    };
    setRedactions((current) => [...current, redaction].sort((a, b) => a.start - b.start));
    setSelectedRedactionId(redaction.id);
  }

  function updateRedaction(id: string, patch: Partial<Redaction>, options: { live?: boolean } = {}) {
    const moved = ["x", "y", "width", "height", "start", "end"].some((key) => key in patch);
    setRedactions((current) => current.map((redaction) => redaction.id === id
      ? { ...redaction, ...patch, track: moved || patch.follow === false ? null : redaction.track ?? null }
      : redaction));
    if (options.live) return;
    const current = redactionsRef.current.find((redaction) => redaction.id === id);
    if (current && (patch.follow ?? current.follow) && (moved || patch.follow === true)) scheduleFollow(id);
  }

  function scheduleFollow(id: string) {
    window.clearTimeout(followTimersRef.current.get(id));
    followTimersRef.current.set(id, window.setTimeout(() => void followRedaction(id), 350));
  }

  async function followRedaction(id: string) {
    const redaction = redactionsRef.current.find((item) => item.id === id);
    if (!redaction?.follow || !projectId) return;
    const geometry = redactionGeometry(redaction);
    setFollowingRedactionIds((current) => new Set([...current, id]));
    setFollowError(null);
    try {
      const track = await window.openVideoCraft.editor.trackRedaction({
        projectId,
        timelineSegments: timelineSegmentsRef.current,
        redactions: [{ ...redaction, track: null }]
      });
      // Drop the result if the box moved again while it was being tracked.
      setRedactions((current) => current.map((item) =>
        item.id === id && item.follow && redactionGeometry(item) === geometry ? { ...item, track } : item));
    } catch (trackError) {
      setFollowError(trackError instanceof Error ? trackError.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(trackError));
    } finally {
      setFollowingRedactionIds((current) => new Set([...current].filter((item) => item !== id)));
    }
  }

  // Before export: does anything a hidden area covers show just outside its
  // time range? Runs while the export dialog is open, again after each fix.
  const [redactionExposures, setRedactionExposures] = useState<{ running: boolean; exposures: RedactionExposure[] } | null>(null);
  const enabledRedactionsKey = useMemo(() => JSON.stringify(redactions
    .filter((redaction) => redaction.enabled !== false)
    .map((redaction) => [redaction.id, redaction.x, redaction.y, redaction.width, redaction.height, redaction.start, redaction.end, redaction.follow, redaction.track?.length ?? 0])), [redactions]);
  const segmentsKey = getSegmentsKey(timelineSegments);
  useEffect(() => {
    const enabled = redactionsRef.current.filter((redaction) => redaction.enabled !== false);
    if (!editorExport.exportDialogOpen || exporting || !projectId || enabled.length === 0) {
      setRedactionExposures(null);
      return;
    }
    let cancelled = false;
    setRedactionExposures((current) => ({ running: true, exposures: current?.exposures ?? [] }));
    const timer = window.setTimeout(() => {
      window.openVideoCraft.editor.checkRedactions({ projectId, timelineSegments: timelineSegmentsRef.current, redactions: enabled })
        .then((exposures) => { if (!cancelled) setRedactionExposures({ running: false, exposures }); })
        .catch(() => { if (!cancelled) setRedactionExposures(null); });
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [editorExport.exportDialogOpen, exporting, projectId, enabledRedactionsKey, segmentsKey]);

  // Before export: a quiet voice is the most common audio problem.
  const [voiceLoudness, setVoiceLoudness] = useState<{ running: boolean; lufs: number | null } | null>(null);
  const [loudnessDismissed, setLoudnessDismissed] = useState(false);
  const exportHasSound = editorExport.exportSettings.format !== "gif";
  const loudnessKey = JSON.stringify([segmentsKey, audioLevels, masterVolume, backgroundAudioIds]);
  useEffect(() => {
    if (!editorExport.exportDialogOpen) setLoudnessDismissed(false);
    if (!editorExport.exportDialogOpen || exporting || !projectId || voiceCleanup.loudness || !exportHasSound) {
      setVoiceLoudness(null);
      return;
    }
    let cancelled = false;
    setVoiceLoudness((current) => ({ running: true, lufs: current?.lufs ?? null }));
    const timer = window.setTimeout(() => {
      window.openVideoCraft.editor.measureVoiceLoudness({
        projectId,
        timelineSegments: timelineSegmentsRef.current,
        audioLevels,
        masterVolume,
        backgroundAudioIds,
        voiceCleanup: null,
        musicDucking: null
      })
        .then((lufs) => { if (!cancelled) setVoiceLoudness({ running: false, lufs }); })
        .catch(() => { if (!cancelled) setVoiceLoudness(null); });
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // loudnessKey stands for the timeline and levels.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorExport.exportDialogOpen, exporting, projectId, voiceCleanup.loudness, exportHasSound, loudnessKey]);

  const privacyCheck = useMemo<PrivacyCheck | null>(() => {
    if (!redactionExposures && !voiceLoudness) return null;
    const warnings: PrivacyCheck["warnings"] = [];
    const lufs = voiceLoudness?.lufs;
    if (lufs != null && lufs > -70 && lufs < quietVoiceLufs && !loudnessDismissed) {
      warnings.push({
        key: "loudness",
        icon: "volume",
        title: `Your voice is quiet (−${Math.abs(Math.round(lufs))} LUFS)`,
        detail: "YouTube plays videos at about −14 LUFS, so viewers would have to turn it up.",
        fixLabel: "Level to −14",
        onFix: () => setAudioCleanup((current) => ({
          ...current,
          voice: { ...defaultVoiceCleanup, ...current.voice, loudness: true, target: -14 }
        })),
        showLabel: "Keep as is",
        onShow: () => setLoudnessDismissed(true)
      });
    }
    if (!redactionExposures) {
      return { running: Boolean(voiceLoudness?.running), runningLabel: "Checking the sound…", warnings };
    }
    for (const exposure of redactionExposures.exposures) {
      const redaction = redactions.find((item) => item.id === exposure.redactionId);
      if (!redaction) continue;
      const name = redaction.label || "Hidden area";
      const before = exposure.edge === "before";
      warnings.push({
        key: `${exposure.redactionId}:${exposure.edge}`,
        // The check looks 3 s past each edge, so 3 s means "at least".
        title: `What “${name}” hides shows for ${exposure.seconds >= 2.95 ? "3 s or more" : `${exposure.seconds.toFixed(1)} s`}`,
        detail: before
          ? `At ${formatClock(exposure.at)}, just before “${name}” starts hiding it.`
          : `At ${formatClock(exposure.at)}, right after “${name}” stops hiding it.`,
        fixLabel: before ? "Start it earlier" : "End it later",
        onFix: () => updateRedaction(redaction.id, before
          ? { start: Math.max(0, exposure.at - 0.1) }
          : { end: Math.min(timelineEnd, exposure.at + exposure.seconds + 0.1) }),
        onShow: () => {
          editorExport.closeExportDialog();
          selectRedaction(redaction);
          seek(before ? exposure.at : Math.min(timelineEnd, exposure.at + 0.05));
        }
      });
    }
    return { running: redactionExposures.running || Boolean(voiceLoudness?.running), warnings };
  }, [redactionExposures, redactions, timelineEnd, voiceLoudness, loudnessDismissed]);

  function removeRedaction(id: string) {
    setRedactions((current) => current.filter((redaction) => redaction.id !== id));
    setSelectedRedactionId((current) => current === id ? null : current);
  }

  function selectRedaction(redaction: Redaction) {
    setSelectedRedactionId(redaction.id);
    setActiveTool("hide");
    const now = currentTimeRef.current;
    if (now < redaction.start || now > redaction.end) seek(redaction.start);
  }

  // "Use for new projects": a never-edited project starts with the watermark
  // and lower third, once its recordings are on the timeline.
  const appliedNewProjectBrandRef = useRef(false);
  useEffect(() => {
    if (!isEditorStateReady || !isNewProject || appliedNewProjectBrandRef.current) return;
    if (!brandKit.kit?.useForNewProjects || timelineSegments.length === 0) return;
    appliedNewProjectBrandRef.current = true;
    void addBrandParts(["watermark", "lower_third"]).catch(() => undefined);
  }, [isEditorStateReady, isNewProject, brandKit.kit, timelineSegments.length]);

  // An agent's apply_brand_kit arrives as a request for the open editor.
  const handledBrandKitIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const request = brandState.pendingBrandKit;
    if (!isEditorStateReady || !request) return;
    if (handledBrandKitIdsRef.current.has(request.requestId)) return;
    handledBrandKitIdsRef.current.add(request.requestId);
    setBrandState((current) => ({ ...current, pendingBrandKit: null }));
    void addBrandParts(request.parts).catch((brandError) => {
      setError(`Brand kit: ${brandError instanceof Error ? brandError.message : String(brandError)}`);
    });
  }, [isEditorStateReady, brandState.pendingBrandKit]);

  // Markers: flags on the timeline; chapter markers become chapters on export.
  const chapterCount = useMemo(() => getChapters(markers, timelineEnd).length, [markers, timelineEnd]);

  function addMarkerAtPlayhead() {
    const time = Math.max(0, Math.round(currentTimeRef.current * 100) / 100);
    const existing = markers.find((marker) => Math.abs(marker.time - time) < 0.25);
    setActiveTool("markers");
    if (existing) {
      setSelectedMarkerId(existing.id);
      return;
    }
    const marker: TimelineMarker = { id: createId("marker"), time, title: "", chapter: true };
    setMarkers((current) => [...current, marker].sort((a, b) => a.time - b.time));
    setSelectedMarkerId(marker.id);
  }

  function updateMarker(id: string, patch: Partial<TimelineMarker>) {
    setMarkers((current) => current.map((marker) => marker.id === id ? { ...marker, ...patch } : marker));
  }

  function removeMarker(id: string) {
    setMarkers((current) => current.filter((marker) => marker.id !== id));
    setSelectedMarkerId((current) => current === id ? null : current);
  }

  function selectMarker(marker: TimelineMarker) {
    seek(marker.time);
    setSelectedMarkerId(marker.id);
    setActiveTool("markers");
  }

  function jumpMarker(direction: 1 | -1) {
    const now = currentTimeRef.current;
    const target = direction > 0
      ? markers.find((marker) => marker.time > now + 0.05)
      : [...markers].reverse().find((marker) => marker.time < now - 0.05);
    if (target) {
      seek(target.time);
      setSelectedMarkerId(target.id);
    }
  }

  function previewFrom(time: number) {
    seek(time);
    if (!playingRef.current) void togglePlayback();
  }

  // The single write path for media clip selection: pointer presses, keyboard
  // activation, right-click, and trims all land here so the inspector item,
  // the other timed selections, and the marquee stay consistent.
  function applyTimelineClipSelection(
    segmentIds: string[],
    primaryId: string | null,
    options: { keepRange?: boolean } = {}
  ) {
    setSelectedZoomId(null);
    setSelectedSpeedId(null);
    setSelectedSubtitleId(null);
    setSelectedTextOverlayId(null);
    setSelectedTransitionId(null);
    setTimelineContextMenu(null);
    setSelectedTimelineSegmentIds(segmentIds);
    setSelectedTimelineSegmentId(primaryId);
    if (!options.keepRange) setTimelineRangeSelection(null);
    const primary = primaryId
      ? timelineSegments.find((segment) => segment.id === primaryId)
      : null;
    if (primary) setSelectedItemId(primary.itemId);
  }

  const linkedTimelineSegmentIds = getLinkedRecordingAudioIdsForSelection(
    timelineSegments,
    selectedTimelineSegmentIds
  );

  // ---------------------------------------------------------------------------
  // Render.
  // ---------------------------------------------------------------------------

  const leaveToHome = async () => {
    // Flush any pending edits for an existing project (a brand-new edit has no
    // folder yet, so it can't be saved without prompting — just leave). Then
    // disable the beforeunload guard so the navigation actually happens.
    try {
      if (project && hasUnsavedChanges()) {
        await saveState(true);
      }
    } catch {
      // Even if the final save fails, still let the user leave the editor.
    }
    allowUnload();
    await window.openVideoCraft.windows.openMain();
  };

  const displayProjectName = project?.name ?? pendingProjectName;
  const renameProject = async (nextName: string) => {
    const trimmed = nextName.trim();
    if (!project) {
      setPendingProjectName(trimmed);
      return;
    }
    if (trimmed === project.name) {
      return;
    }
    try {
      const updated = await window.openVideoCraft.projects.rename({
        projectId: project.id,
        name: trimmed
      });
      setProject(updated);
    } catch (renameError) {
      setError(renameError instanceof Error ? renameError.message : "Could not rename the project.");
    }
  };

  const setClipTransition = (input: Omit<ClipTransition, "id">) => {
    const transitionId = `${input.fromSegmentId}:${input.toSegmentId}:transition`;
    setTransitions((current) => {
      const next = [
        ...current.filter((item) =>
          item.fromSegmentId !== input.fromSegmentId ||
          item.toSegmentId !== input.toSegmentId
        ),
        { ...input, id: transitionId }
      ];
      try {
        validateClipTransitions(timelineSegments, next);
        setSelectedTransitionId(transitionId);
        setError(null);
        return next;
      } catch (transitionError) {
        setError(
          transitionError instanceof Error
            ? transitionError.message
            : String(transitionError)
        );
        return current;
      }
    });
  };

  const removeClipTransition = (fromSegmentId: string, toSegmentId: string) => {
    setTransitions((current) => current.filter((item) =>
      item.fromSegmentId !== fromSegmentId || item.toSegmentId !== toSegmentId
    ));
    setSelectedTransitionId(null);
  };

  return (
    <main className="editor-app grid h-dvh min-h-0 overflow-hidden bg-[#0b0b0d] p-0 text-[#f5f5f6]">
      <section
        className="editor-shell grid h-dvh w-full min-h-0 min-w-0 overflow-hidden bg-[#0b0b0d]"
        style={{
          gridTemplateRows: timelineVisible
            ? `auto minmax(0, 1fr) ${timelinePanelHeight}px`
            : "auto minmax(0, 1fr)"
        }}
      >
        <EditorTopbar
          projectName={displayProjectName}
          exporting={exporting}
          canExport={canExport}
          onBackHome={() => void leaveToHome()}
          onRename={renameProject}
          onOpenExport={openExportDialog}
          onSave={() => void saveState()}
        />

        <AiConnectionDialog
          open={aiDialogOpen}
          lastAgentEdit={lastAgentEdit}
          onClose={() => setAiDialogOpen(false)}
          onUndo={undoLastAgentEdit}
          onProviderKeysChanged={() => void refreshProviderKeys()}
        />

        {editorExport.exportDialogOpen ? (
          <ExportDialog
            chapterCount={chapterCount}
            privacyCheck={privacyCheck}
            settings={editorExport.exportSettings}
            hasSubtitles={editorExport.hasSubtitles}
            subtitleLanguages={[
              { code: null, name: originalLanguage.name },
              ...translationState.translations.map((item) => ({ code: item.language, name: item.name }))
            ]}
            subtitleLanguage={translationState.shown}
            onSubtitleLanguage={(code) => setTranslationState((current) => ({ ...current, shown: code }))}
            selectionAvailable={editorExport.exportSelectionAvailable}
            range={editorExport.exportRange}
            rangeFromSelection={editorExport.exportRangeFromSelection}
            outputDuration={editorExport.exportOutputDuration}
            fileName={editorExport.exportFileName}
            folder={editorExport.exportFolder}
            exporting={exporting}
            exportProgress={editorExport.exportProgress}
            exportRun={editorExport.exportRun}
            previewFrameAt={editorExport.previewFrameAt}
            onClose={editorExport.closeExportDialog}
            onCancelExport={() => void editorExport.cancelExport()}
            onExport={() => void editorExport.exportCurrentVideo()}
            onChangeSettings={editorExport.updateExportSettings}
            onApplyPreset={editorExport.applyPreset}
            onChangeSaveTarget={() => void editorExport.changeSaveTarget()}
          />
        ) : null}
        <EditorNotifications error={error} exportMessage={exportMessage} onDismissError={() => setError(null)} onDismissMessage={() => setExportMessage(null)} />
        {!error && !exportMessage && editorExport.finishedExport ? (
          <ExportFinishedCard
            finished={editorExport.finishedExport}
            onReveal={editorExport.revealFinishedExport}
            onDismiss={editorExport.dismissFinishedExport}
          />
        ) : null}
        {!error && !exportMessage && !editorExport.finishedExport ? <UpdateNotification status={updateStatus} onInstall={() => void installUpdate()} /> : null}

        <div
          className="editor-workspace grid min-h-0 min-w-0 overflow-hidden"
          ref={workspaceRef}
          style={workspaceStyle}
        >
          <div className="editor-library relative flex min-h-0 min-w-0 overflow-hidden bg-[#0b0b0d]">
            <ToolRail activeTool={activeTool} onToolChange={setActiveTool} />

            <aside className="editor-library-panel my-1.5 mr-1 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl bg-black p-2.5">
              <div
                className="editor-tool-panel-switch flex min-h-0 flex-1 flex-col"
                data-editor-tool-panel={activeTool}
                key={activeTool}
              >
                {activeTool === "media" ? (
                  <MediaPanel
                    activeTab={activePanel}
                    visibleMedia={visibleMedia}
                    selectedItemId={selectedItem?.id ?? null}
                    onImport={() => void importMedia()}
                    onImportPaths={(filePaths) => void importMediaFromPaths(filePaths)}
                    onTabChange={setActivePanel}
                    onSelectItem={selectTimelineItem}
                    onItemDuration={updateMediaDuration}
                    onRemoveItem={removeImportedMedia}
                  />
                ) : (
                  <EditorToolPanel
            activeTool={activeTool}
            cleanup={cleanup}
            onPreviewFrom={previewFrom}
            colorSection={{
              scope: effectiveScope,
              clipAvailable: Boolean(colorTarget),
              clipHasOwnColor: Boolean(colorTarget?.color),
              settings: colorSettings,
              luts: colorState.luts,
              compare: colorCompare,
              busy: colorBusy,
              error: colorError,
              onScope: setColorScope,
              onChange: changeColor,
              onLook: (look) => changeColor({ ...colorLooks.find((item) => item.id === look)!.settings, lut: null }),
              onImportLut: () => void importColorLut(),
              onAutoFix: autoFixColor,
              onCompare: setColorCompare,
              onReset: () => {
                setColorError(null);
                if (effectiveScope === "clip" && colorTarget) {
                  setTimelineSegments((segments) => segments.map((segment) => {
                    if (segment.id !== colorTarget.id) return segment;
                    const { color: _color, ...rest } = segment;
                    return rest;
                  }));
                } else {
                  setColorState((current) => ({ ...current, color: null }));
                }
              }
            }}
            audioCleanup={{
              voice: voiceCleanup,
              ducking: musicDucking,
              hasMusic: timelineSegments.some((segment) => backgroundAudioIds.includes(segment.itemId)),
              listen: cleanupListen,
              onVoiceChange: (patch) => setAudioCleanup((current) => ({ ...current, voice: { ...defaultVoiceCleanup, ...current.voice, ...patch } })),
              onDuckingChange: (patch) => setAudioCleanup((current) => ({ ...current, ducking: { ...defaultMusicDucking, ...current.ducking, ...patch } })),
              onEnhance: () => setAudioCleanup((current) => ({
                ...current,
                voice: { ...defaultVoiceCleanup, ...current.voice, noise: true, noiseAmount: 50, loudness: true, target: -14 }
              }))
            }}
            shapesSection={{
              selected: shapeOverlays.find((shape) => shape.id === selectedShapeId) ?? null,
              stepNumber: selectedShapeId ? getStepNumbers(shapeOverlays).get(selectedShapeId) ?? null : null,
              currentTime,
              onAdd: addShape,
              onUpdate: updateShape,
              onRemove: removeShape
            }}
            layersSection={{
              layers: [...overlaySegments].sort((a, b) => b.lane - a.lane || a.start - b.start).map((segment) => ({
                id: segment.id, name: overlayName(segment), track: segment.lane + 2, kind: overlayKind(segment)
              })),
              hasCamera: Boolean(projectCamera),
              selected: selectedOverlay ? {
                id: selectedOverlay.id, name: overlayName(selectedOverlay), track: selectedOverlay.lane + 2, kind: overlayKind(selectedOverlay),
                placement: selectedOverlay.placement ?? createClipPlacement(overlayKind(selectedOverlay))
              } : null,
              mainClipSelected: timelineSegments.find((segment) => segment.id === selectedTimelineSegmentId)?.track === "video",
              error: trackError,
              onSelect: selectOverlay,
              onPlace: (change) => selectedOverlay && applyTrackEdit([{ type: "set_clip_placement", segmentId: selectedOverlay.id, ...change }]),
              onMoveToMain: () => {
                if (!selectedOverlay) return;
                if (applyTrackEdit([{ type: "move_clip_to_track", segmentId: selectedOverlay.id, track: 1 }])) setSelectedOverlayId(null);
              },
              onRemove: () => {
                if (!selectedOverlay) return;
                if (applyTrackEdit([{ type: "delete_clip", segmentId: selectedOverlay.id, ripple: false }])) setSelectedOverlayId(null);
              },
              onRaiseMainClip: () => {
                if (!selectedTimelineSegmentId) return;
                const id = selectedTimelineSegmentId;
                if (applyTrackEdit([{ type: "move_clip_to_track", segmentId: id, track: 2 }])) selectOverlay(id);
              }
            }}
            canvasSection={{
              shape: canvas.shape,
              layout: canvasLayout,
              hasPointer: Boolean(pointerRecording && pointerRecording.moves.length + pointerRecording.clicks.length > 0),
              hasCamera: Boolean(projectCamera),
              safeAreas,
              error: canvasError,
              onShape: (shape) => applyCanvasEdit([{ type: "set_canvas_shape", shape }]),
              onLayout: (patch) => canvas.shape !== "wide" && applyCanvasEdit([{ type: "set_screen_crop", shape: canvas.shape, ...patch }]),
              onFollow: () => canvas.shape !== "wide" && applyCanvasEdit([{ type: "set_screen_crop", shape: canvas.shape, screen: "follow" }]),
              onResetFraming: () => canvas.shape !== "wide" && applyCanvasEdit([{ type: "set_screen_crop", shape: canvas.shape, x: 50, points: [] }]),
              onAddPoint: addFramingPoint,
              onSafeAreas: setSafeAreas
            }}
            animatePanel={{
              targets: animateTargets,
              target: animateTarget,
              playhead: keyed.playhead,
              values: animateTarget ? keyed.valuesAt(animateTarget) : null,
              keyedHere: animateTarget ? keyed.keyedAtPlayhead(animateTarget) : new Set(),
              keyframeCount: animateTarget ? keyframes.filter((key) => key.target === animateTarget).length : 0,
              easing: (animateTarget && keyframes.find((key) => key.target === animateTarget && Math.abs(key.time - keyed.playhead) < 0.05)?.easing) || keyed.newEasing,
              error: keyframeError,
              onTarget: (target) => {
                setAnimateTargetChoice(target);
                if (target.startsWith("text:")) setSelectedTextOverlayId(target.slice(5));
              },
              onValue: (property, value) => animateTarget && keyed.setValue(animateTarget, property, value),
              onToggleKey: (property) => animateTarget && keyed.toggleKey(animateTarget, property),
              onEasing: (easing) => animateTarget && keyed.setEasing(animateTarget, easing),
              onMove: (move) => animateTarget && keyed.applyMove(animateTarget, move),
              onClear: () => animateTarget && keyed.clearTarget(animateTarget)
            }}
            cursorPanel={{
              recording: pointerRecording,
              loading: pointerLoading,
              settings: cursor,
              clickCount: timelineClicks.length,
              shortcutCount: timelineShortcuts.length,
              clickZooms,
              error: cursorError,
              onChange: (patch) => applyCursorEdit([{ type: "set_cursor", ...patch }]),
              onZoomOnClicks: (depth: ClickZoomDepth) => applyCursorEdit([{ type: "zoom_on_clicks", depth }]),
              onRemoveZooms: (ids) => applyCursorEdit(ids.map((id) => ({ type: "remove_zoom" as const, id }))),
              onSeek: (time) => seek(time)
            }}
            hidePanel={{
              redactions,
              selectedId: selectedRedactionId,
              duration: timelineEnd,
              currentTime,
              followingIds: followingRedactionIds,
              followError,
              onAdd: addRedaction,
              onSelect: selectRedaction,
              onUpdate: (id, patch) => updateRedaction(id, patch),
              onRemove: removeRedaction
            }}
            brandSection={{
              kit: brandKit.kit,
              parts: brandPartState,
              watermark: brandState.watermark,
              lowerThird: brandState.lowerThird,
              onChooseLogo: () => void brandKit.chooseFile("logo"),
              onSetPart: setBrandPart,
              onWatermarkChange: updateWatermark,
              onColorChange: setBrandColor,
              onLowerThirdChange: updateLowerThird,
              onKitChange: (patch) => void brandKit.update(patch)
            }}
            markersPanel={{
              markers,
              duration: timelineEnd,
              selectedMarkerId,
              embedChapters: editorExport.exportSettings.chapters,
              onAddMarker: addMarkerAtPlayhead,
              onUpdateMarker: updateMarker,
              onRemoveMarker: removeMarker,
              onSelectMarker: selectMarker,
              onEmbedChaptersChange: (chapters) => editorExport.updateExportSettings({ chapters })
            }}
            layoutMode={layoutMode}
            screenScale={screenPosition.scale}
            screenAspectRatio={screenAspectRatio}
            screenAspectEnabled={screenAspectEnabled}
            cameraShape={cameraShape}
            cameraBorderStyle={cameraBorderStyle}
            cameraPosition={cameraPosition}
            cameraSize={cameraSize}
            cameraContentTransform={cameraContentTransform}
            masterVolume={masterVolume}
            audioSources={audioSources}
            audioLevels={audioLevels}
            previewItem={previewItem}
            selectedZoomEffect={selectedZoomEffect}
            selectedSpeedEffect={selectedSpeedEffect}
            transitions={transitions}
            selectedTransitionId={selectedTransitionId}
            videoClips={videoTimelineClips}
            sttDownloadProgress={sttDownloadProgress}
            sttStatus={sttStatus}
            sttModelLabel={whisperTranscriptionModelLabel}
            sttProvider={sttProvider}
            providerKeys={providerKeys}
            onCancelTranscription={cancelTranscription}
            onSttProviderChange={(provider) =>
              void updateProviderSettings({ sttProvider: provider })
            }
            onCohereLanguageChange={(language) =>
              void updateProviderSettings({ cohereLanguage: language })
            }
            onOpenAiSettings={() => setAiDialogOpen(true)}
            musicGenerationState={musicGeneration.generationState}
            musicProgress={musicGeneration.progress}
            musicLastLyrics={musicGeneration.lastLyrics}
            onMusicGenerate={(form) => void musicGeneration.generate(form)}
            onMusicCancel={musicGeneration.cancel}
            assistantProjectId={project?.id ?? null}
            assistantEngine={assistantEngine.engine}
            claudeAvailability={assistantEngine.claudeAvailability}
            onAssistantEngineChange={assistantEngine.setEngine}
            assistantMessages={geminiChat.messages}
            assistantSending={geminiChat.sending}
            assistantStatusMessage={geminiChat.statusMessage}
            assistantError={geminiChat.chatError}
            onAssistantSend={(message) => void geminiChat.send(message)}
            onAssistantCancel={geminiChat.cancel}
            onAssistantReset={() => void geminiChat.reset()}
            assistantEngineStatuses={assistantEngine.statuses}
            assistantChats={chatArchive.chats}
            onAssistantNewChat={startNewAssistantChat}
            onAssistantOpenChat={openAssistantChat}
            onAssistantUndoEdit={() => void undoLastAgentEdit()}
            subtitleLanguage={formatSubtitleLanguage(subtitleLanguage)}
            subtitleStyle={subtitleStyle}
            subtitles={subtitles}
            selectedSubtitleId={selectedSubtitleId}
            selectedSubtitle={selectedSubtitle}
            subtitleDuration={timelineDuration}
            currentTime={currentTime}
            textOverlays={textOverlays}
            selectedTextOverlayId={selectedTextOverlayId}
            selectedTextOverlay={selectedTextOverlay}
            activeBackgroundCategory={activeBackgroundCategory}
            backgroundStyle={backgroundStyle}
            videoCornerStyle={videoCornerStyle}
            onSelectItem={selectTimelineItem}
            onLayoutModeChange={(mode) => {
              setLayoutMode(mode);
              // A preset describes a complete look; leftover manual drags or
              // scaling would keep "fill" from filling and "fit" from fitting.
              // The camera moves to the spot the preset's thumbnail shows.
              setScreenPosition({ x: 0, y: 0, scale: 100 });
              setCameraFrame(getLayoutPresetCameraFrame(mode, cameraPosition, cameraSize));
            }}
            onScreenScaleChange={(scale) =>
              setScreenPosition((current) => ({ ...current, scale }))
            }
            onScreenAspectRatioChange={setScreenAspectRatio}
            onCameraShapeChange={setCameraShape}
            onCameraBorderStyleChange={setCameraBorderStyle}
            onCameraPositionChange={selectCameraPosition}
            onCameraSizeChange={selectCameraSize}
            onCameraContentTransformChange={updateCameraContentTransform}
            onCameraContentTransformReset={resetCameraContentTransform}
            onMasterVolumeChange={setMasterVolume}
            onAddBackgroundMusic={() =>
              void importMedia({ backgroundAudio: true, selectFirst: false })
            }
            onSetAudioLevel={setAudioLevel}
            onAddZoom={addZoomEffect}
            onUpdateZoom={updateZoomEffect}
            onRemoveZoom={removeZoomEffect}
            onPreviewZoomCurve={(effect, progress) =>
              setZoomPreviewTime(
                progress === null ? null : getZoomPreviewTime(effect, progress)
              )
            }
            onAddSpeed={addSpeedEffect}
            onUpdateSpeed={updateSpeedEffect}
            onRemoveSpeed={removeSpeedEffect}
            onSetTransition={setClipTransition}
            onRemoveTransition={removeClipTransition}
            onAddSubtitle={addSubtitle}
            onGenerateSubtitles={() => {
              // Keep the first click anchored to Subtitles while async audio
              // preparation and the Whisper worker begin.
              setActiveTool("subtitles");
              void generateSubtitles();
            }}
            onSubtitleStyleChange={setSubtitleStyle}
            onUpdateSubtitle={updateSubtitle}
            onSelectSubtitle={setSelectedSubtitleId}
            subtitleLanguages={{
              originalCode: originalLanguage.code,
              originalName: originalLanguage.name,
              subtitles,
              translations: translationState.translations,
              shown: translationState.shown,
              translating,
              error: translationError,
              engine: assistantEngine.engine,
              engineReadiness: (engine) => assistantEngine.statuses[engine]?.readiness ?? "checking",
              onShow: (language) => setTranslationState((current) => ({ ...current, shown: language })),
              onTranslate: (language) => void translateSubtitlesInto(language),
              onRemove: (language) => setTranslationState((current) => ({
                translations: current.translations.filter((item) => item.language !== language),
                shown: current.shown === language ? null : current.shown
              })),
              onEngine: assistantEngine.setEngine,
              onEditLine: (language, id, text) => setTranslationState((current) => ({
                ...current,
                translations: current.translations.map((item) => {
                  if (item.language !== language) return item;
                  const lines = { ...item.lines };
                  if (text) lines[id] = text; else delete lines[id];
                  return { ...item, lines };
                })
              })),
              onShorten: (language, ids) => void shortenTranslatedLines(language, ids),
              onShowLine: (id) => {
                const line = subtitles.find((subtitle) => subtitle.id === id);
                if (!line) return;
                setSelectedSubtitleId(id);
                seek(line.start + Math.min(0.3, (line.end - line.start) / 2));
              },
              onOpenAssistant: () => setActiveTool("assistant")
            }}
            transcriptView={{
              sentences: transcriptSentences,
              cutSeconds: transcriptCutSeconds,
              currentTime,
              onCut: (indexes) => {
                // Runs of chosen words in each sentence.
                const cuts = transcriptSentences.flatMap((sentence) => {
                  const runs: Array<{ sentenceId: string; fromWord: number; toWord: number }> = [];
                  sentence.words.forEach((word, position) => {
                    if (!indexes.has(word.index) || word.start === null) return;
                    const last = runs.at(-1);
                    if (last && last.toWord === position - 1) last.toWord = position;
                    else runs.push({ sentenceId: sentence.id, fromWord: position, toWord: position });
                  });
                  return runs;
                });
                if (cuts.length > 0) applyTranscriptEdit({ type: "cut_words", cuts });
              },
              onRestore: (sentenceIds) => applyTranscriptEdit(sentenceIds ? { type: "restore_words", sentenceIds } : { type: "restore_words" }),
              onSeek: (time) => seek(time),
              onAddMarker: (time, title) => {
                const marker: TimelineMarker = { id: createId("marker"), time: Math.round(time * 100) / 100, title, chapter: false };
                setMarkers((current) => [...current, marker].sort((a, b) => a.time - b.time));
              }
            }}
            onAddTextOverlay={() => addTextOverlayAt(currentTime)}
            onSelectTextOverlay={setSelectedTextOverlayId}
            onUpdateTextOverlay={updateTextOverlay}
            onRemoveTextOverlay={removeTextOverlay}
            onBackgroundCategoryChange={setActiveBackgroundCategory}
            onBackgroundStyleChange={setBackgroundStyle}
            onUploadCustomBackground={() => void importCustomBackground()}
            onCornerStyleChange={setVideoCornerStyle}
          />
                )}
              </div>
            </aside>

            <WorkspaceResizeHandle
              edge="right"
              label="Resize tool panel"
              onPointerDown={(event) => beginPanelResize(event, "library")}
              onPointerMove={movePanelResize}
              onPointerUp={endPanelResize}
              onDoubleClick={() => resetPanelWidth("library")}
              onNudge={(deltaX) => nudgePanelWidth("library", deltaX)}
            />
          </div>

          <EditorPreviewPanel
            overlayClips={{
              clips: previewOverlayClips,
              selectedId: selectedOverlayId,
              editable: activeTool === "layout",
              onSelect: selectOverlay,
              onMove: (id, x, y) => {
                const segment = overlaySegments.find((item) => item.id === id);
                if (!segment) return;
                if (trackFlags(segment.lane).locked) {
                  setTrackError(`Video ${segment.lane + 2} is locked.`);
                  return;
                }
                applyTrackEdit([{ type: "set_clip_placement", segmentId: id, x, y }]);
              }
            }}
            canvas={canvasLayout && canvas.shape !== "wide"
              ? {
                shape: canvas.shape,
                layout: canvasLayout,
                safeAreas,
                editable: activeTool === "layout" && canvasLayout.screen !== "fit",
                onFrame: frameCanvas
              }
              : null}
            shapes={shapeOverlays}
            clickEffect={cursor.clickEffect !== "off" && timelineClicks.length > 0
              ? { effect: cursor.clickEffect, color: cursor.clickColor, clicks: timelineClicks }
              : null}
            shortcutPills={shortcutPills}
            screenColor={screenColor}
            shapesEditable={activeTool === "text"}
            selectedShapeId={selectedShapeId}
            onShapeSelect={(id) => { setSelectedShapeId(id); setSelectedTextOverlayId(null); }}
            onShapeChange={(id, box) => updateShape(id, box)}
            redactions={redactions}
            redactionsEditable={activeTool === "hide"}
            selectedRedactionId={selectedRedactionId}
            onRedactionSelect={(id) => setSelectedRedactionId(id)}
            onRedactionChange={(id, box, done) => updateRedaction(id, box, { live: !done })}
            watermark={brandState.watermark}
            watermarkUrl={watermarkUrl}
            lowerThird={brandState.lowerThird}
            previewClassName={previewClassName}
            previewFrameStyle={previewFrameStyle}
            previewQuality={previewQuality}
            previewZoom={previewZoom}
            previewItem={previewItem}
            videoTimelineClips={videoTimelineClips}
            transitions={transitions}
            audioTimelineClips={audioTimelineClips}
            isProjectCompositionSelected={isProjectCompositionSelected}
            projectCamera={projectCamera}
            layoutMode={layoutMode}
            screenStyle={screenStyle}
            cameraStyle={keyed.cameraOpacity !== undefined && cameraStyle ? { ...cameraStyle, opacity: keyed.cameraOpacity } : cameraStyle}
            cameraVideoStyle={cameraVideoStyle}
            screenEditEnabled={screenEditEnabled && activeTool !== "hide"}
            cameraEditEnabled={cameraEditEnabled && activeTool !== "hide"}
            snapOverlay={snapOverlay}
            activeSubtitle={shownActiveSubtitle}
            subtitleStyle={subtitleStyle}
            textOverlays={keyed.animatedTextOverlays}
            selectedTextOverlayId={selectedTextOverlayId}
            currentTime={currentTime}
            playing={playing}
            currentFrame={currentFrame}
            totalFrames={totalFrames}
            duration={timelineDuration}
            masterVolume={masterVolume}
            onMasterVolumeChange={setMasterVolume}
            onTogglePlayback={() => void togglePlayback()}
            onSeekFrame={seekFrame}
            mainVideoRef={mainVideoRef}
            cameraRef={cameraRef}
            audioElsRef={audioElsRef}
            onScreenEditPointerDown={beginScreenLayoutDrag}
            onCameraEditPointerDown={beginCameraLayoutDrag}
            onMediaReady={() =>
              syncMediaToTime(currentTimeRef.current, playingRef.current, "media-ready")
            }
            onDuration={updateDuration}
            onMediaDuration={updateMediaDuration}
            onScreenDimensions={(width, height) =>
              setScreenMediaAspect(width > 0 && height > 0 ? width / height : null)
            }
            onPreviewQualityChange={setPreviewQuality}
            onPreviewZoomChange={(zoom) => setPreviewZoom(clampNumber(zoom, 0.65, 1.6))}
            onSubtitleClick={(subtitleId) => {
              setSelectedSubtitleId(subtitleId);
              setActiveTool("subtitles");
            }}
            onTextOverlayClick={(textOverlayId) => {
              setSelectedTextOverlayId(textOverlayId);
              setActiveTool("text");
            }}
            onTextOverlayMove={(textOverlayId, x, y) => {
              keyed.moveTextOverlay(textOverlayId, x, y);
            }}
          />
        </div>

        <EditorTimelineSection
          visible={timelineVisible}
          bodyRef={timelineBodyRef}
          onResizePointerDown={beginTimelinePanelResize}
          onResizePointerMove={moveTimelinePanelResize}
          onResizePointerUp={endTimelinePanelResize}
          onResizeDoubleClick={resetTimelinePanelHeight}
          timelineZoom={timelineZoom}
          onZoomIn={zoomTimelineIn}
          onZoomOut={zoomTimelineOut}
          onZoomReset={resetTimelineZoom}
          onZoomWheel={zoomTimelineWithWheel}
          onRulerPointerDown={beginTimelineRulerPointer}
          onRulerPointerMove={moveTimelineRulerPointer}
          onRulerPointerUp={endTimelineRulerPointer}
          onRulerPointerCancel={cancelTimelineRulerPointer}
          onRulerContract={contractTimelineRulerDuration}
          onRulerExpand={expandTimelineRulerDuration}
          onRulerReset={resetTimelineRulerDuration}
          activeTool={activeTool}
          playing={playing}
          scrubbing={scrubbingTimeline}
          currentTime={currentTime}
          currentFrame={currentFrame}
          totalFrames={totalFrames}
          playheadPercent={playheadPercent}
          contentDuration={timelineDuration}
          renderDuration={timelineRenderDuration}
          videoClips={videoTimelineClips}
          audioTracks={audioTimelineTracks}
          audioLevels={audioLevels}
          onSetAudioLevel={setAudioLevel}
          zoomEffects={zoomEffects}
          speedEffects={speedEffects}
          transitions={transitions}
          subtitles={subtitles}
          subtitleProcessing={sttStatus === "loading" || sttStatus === "transcribing"}
          subtitleProcessingRanges={sttActivityRanges}
          textOverlays={textOverlays}
          markers={markers}
          onMarkerClick={selectMarker}
          shapeClips={{
            shapes: shapeOverlays,
            duration: timelineEnd,
            selectedId: selectedShapeId,
            onSelect: selectShape,
            onChange: (id, range) => updateShape(id, range)
          }}
          keyframeLanes={keyed.lanes.map((lane) => ({
            target: lane.target,
            label: animateTargets.find((item) => item.id === lane.target)?.label ?? "Layer",
            points: lane.points,
            duration: timelineEnd,
            onSeek: (time) => seek(time),
            onRetime: (from, to) => keyed.retime(lane.target, from, to),
            onEasing: (time, easing) => keyed.setEasingAtTime(lane.target, time, easing),
            onRemove: (time) => keyed.removeAtTime(lane.target, time)
          }))}
          overlayLanes={{
            lanes: [...overlayLanes].reverse().map((lane) => ({
              lane,
              hidden: Boolean(trackFlags(lane).hidden),
              locked: Boolean(trackFlags(lane).locked),
              clips: overlaySegments.filter((segment) => segment.lane === lane).map((segment) => ({
                id: segment.id, label: overlayName(segment), kind: overlayKind(segment), start: segment.start, end: segment.end
              }))
            })),
            duration: timelineEnd,
            selectedId: selectedOverlayId,
            onSelect: selectOverlay,
            onChange: (id, range) => {
              const segment = overlaySegments.find((item) => item.id === id);
              if (!segment) return;
              const leftTrim = Math.abs(range.end - segment.end) < 0.001 && Math.abs(range.start - segment.start) > 0.001;
              applyTrackEdit([{
                type: "move_clip_to_track", segmentId: id, track: segment.lane + 2, start: range.start, end: range.end,
                sourceStart: Math.max(0, segment.sourceStart + (leftTrim ? range.start - segment.start : 0))
              }]);
            },
            onToggleHidden: (lane) => applyTrackEdit([{ type: "set_video_track", track: lane + 2, hidden: !trackFlags(lane).hidden }]),
            onToggleLocked: (lane) => applyTrackEdit([{ type: "set_video_track", track: lane + 2, locked: !trackFlags(lane).locked }])
          }}
          framingLane={canvasLayout && canvas.shape !== "wide" && canvasLayout.screen !== "fit"
            ? {
              points: canvasLayout.points,
              duration: timelineEnd,
              onSeek: (time) => seek(time),
              onChange: (points) => canvas.shape !== "wide" && applyCanvasEdit([{ type: "set_screen_crop", shape: canvas.shape, points }])
            }
            : null}
          hideLane={{
            redactions,
            duration: timelineEnd,
            selectedId: selectedRedactionId,
            onSelect: selectRedaction,
            onChange: (id, range, done) => updateRedaction(id, range, { live: !done })
          }}
          selectedSegmentId={selectedTimelineSegmentId}
          selectedSegmentIds={selectedTimelineSegmentIds}
          linkedSegmentIds={linkedTimelineSegmentIds}
          rangeSelection={timelineRangeSelection}
          selectedZoomId={selectedZoomId}
          selectedSpeedId={selectedSpeedId}
          selectedSubtitleId={selectedSubtitleId}
          selectedTextOverlayId={selectedTextOverlayId}
          contextMenu={timelineContextMenu}
          contextMenuCleanup={contextMenuCleanup}
          contextMenuColor={contextMenuColor}
          canSplitAtContextMenu={
            timelineContextMenu
              ? canSplitTimelineSegmentAt(timelineSegments, timelineContextMenu)
              : false
          }
          canSplitAtPlayhead={Boolean(
            findSplittableTimelineSegment(timelineSegments, selectedTimelineSegmentId, currentTime)
          )}
          onTogglePlayback={() => void togglePlayback()}
          onSeekFrame={seekFrame}
          onUndo={undoTimelineEdit}
          onRedo={redoTimelineEdit}
          onSplitAtPlayhead={() =>
            splitTimelineSegment(selectedTimelineSegmentId, currentTime)
          }
          onDeleteSelected={() => deleteSelectedTimelineSegment()}
          onSelectClip={(clip, additive) => {
            // Keyboard activation; pointer presses select through the drag hook.
            const press = resolveTimelineClipPress(selectedTimelineSegmentIds, clip.id, additive);
            applyTimelineClipSelection(
              press.collapseOnRelease ? [clip.id] : press.ids,
              press.primaryId
            );
          }}
          onSelectZoom={(effect) => {
            setSelectedTimelineSegmentId(null);
            setSelectedTimelineSegmentIds([]);
            setTimelineRangeSelection(null);
            setSelectedZoomId(effect.id);
            setSelectedSpeedId(null);
            setSelectedSubtitleId(null);
            setSelectedTextOverlayId(null);
            setSelectedTransitionId(null);
            setActiveTool("zoom");
          }}
          onSelectSpeed={(effect) => {
            setSelectedTimelineSegmentId(null);
            setSelectedTimelineSegmentIds([]);
            setTimelineRangeSelection(null);
            setSelectedZoomId(null);
            setSelectedSpeedId(effect.id);
            setSelectedSubtitleId(null);
            setSelectedTextOverlayId(null);
            setSelectedTransitionId(null);
            setActiveTool("speed");
          }}
          onSelectTransition={(transition) => {
            setSelectedTransitionId(transition.id);
            setActiveTool("transitions");
            const from = videoTimelineClips.find(
              (clip) => clip.id === transition.fromSegmentId
            );
            if (from) seek(from.start + from.duration);
          }}
          onDropTransition={(transition) => {
            setClipTransition(transition);
            setActiveTool("transitions");
          }}
          onSelectSubtitle={(subtitleId) => {
            setSelectedTimelineSegmentId(null);
            setSelectedTimelineSegmentIds([]);
            setTimelineRangeSelection(null);
            setSelectedZoomId(null);
            setSelectedSpeedId(null);
            setSelectedSubtitleId(subtitleId);
            setSelectedTextOverlayId(null);
            setSelectedTransitionId(null);
            setActiveTool("subtitles");
          }}
          onSelectTextOverlay={(overlay) => {
            setSelectedTimelineSegmentId(null);
            setSelectedTimelineSegmentIds([]);
            setTimelineRangeSelection(null);
            setSelectedZoomId(null);
            setSelectedSpeedId(null);
            setSelectedSubtitleId(null);
            setSelectedTextOverlayId(overlay.id);
            setSelectedTransitionId(null);
            setActiveTool("text");
          }}
          onTrimPointerDown={beginTimelineClipTrim}
          onMovePointerDown={beginTimelineClipMove}
          onZoomDragPointerDown={beginZoomClipDrag}
          onSpeedDragPointerDown={beginSpeedClipDrag}
          onSubtitleDragPointerDown={beginSubtitleClipDrag}
          onTextOverlayDragPointerDown={beginTextOverlayClipDrag}
          onBodyPointerDown={beginTimelineScrub}
          onBodyPointerMove={moveTimelineScrub}
          onBodyPointerUp={endTimelineScrub}
          onBodyContextMenu={openTimelineContextMenu}
          onBodyDragOver={handleTimelineDragOver}
          onBodyDrop={handleTimelineBodyDrop}
          onContextMenuSplit={() => {
            if (timelineContextMenu) {
              splitTimelineSegment(timelineContextMenu.segmentId, timelineContextMenu.time);
            }
          }}
          onContextMenuDelete={() => {
            if (!timelineContextMenu) return;
            // Right-clicking inside a selection acts on the whole selection.
            if (
              timelineContextMenu.segmentId &&
              selectedTimelineSegmentIds.includes(timelineContextMenu.segmentId)
            ) {
              deleteSelectedTimelineSegment();
            } else {
              deleteTimelineSegment(timelineContextMenu.segmentId);
            }
          }}
        />
      </section>
    </main>
  );
}
