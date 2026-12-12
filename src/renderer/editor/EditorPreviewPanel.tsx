/**
 * Preview shell: the framed preview area, the transport bar (skip / step /
 * play), and the hidden audio elements that play timeline audio clips.
 */
import type { PreviewColor } from "./PreviewVideo";
import type {
  CSSProperties,
  MutableRefObject,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  RefObject
} from "react";
import { PreviewContent } from "./PreviewContent";
import { PreviewLayoutGrid } from "./PreviewLayoutGrid";
import { PreviewQualityControl } from "./PreviewQualityControl";
import {
  getPreviewTransitionLayerStyle,
  PreviewTransitionLayer
} from "./PreviewTransitionLayer";
import { PreviewTransportBar } from "./PreviewTransportBar";
import { TimelineAudioElements } from "./TimelineAudioElements";
import { TextOverlayLayer } from "./TextOverlayLayer";
import { LowerThirdLayer, WatermarkLayer } from "./BrandOverlayLayers";
import { RedactionLayer } from "./RedactionLayer";
import { ClickEffectLayer } from "./ClickEffectLayer";
import { CanvasViewport } from "./CanvasViewport";
import { SubtitleOverlay } from "./PreviewContent";
import type { CanvasLayout, CanvasShape } from "../../shared/editor-domain";
import { ShapeOverlayLayer } from "./ShapeOverlayLayer";
import { OverlayClipLayer, type OverlayClipLayerProps } from "./OverlayClipLayer";
import { useElementFullscreen } from "./useElementFullscreen";
import { getActiveTimelineTransition } from "./transition-utils";
import type { ViewportSnapOverlay } from "./layout-snapping";
import type { PreviewQuality } from "./preview-quality";
import type {
  EditorMediaItem,
  ClipTransition,
  LayoutMode,
  ScreenLayoutDragMode,
  SubtitleSegment,
  SubtitleStyle,
  LowerThird,
  Redaction,
  ShapeOverlay,
  TextOverlay,
  TimelineMediaClip,
  Watermark
} from "./types";

export function EditorPreviewPanel(props: {
  previewClassName: string;
  previewFrameStyle: CSSProperties;
  previewQuality: PreviewQuality;
  previewZoom: number;
  previewItem: EditorMediaItem | null;
  videoTimelineClips: TimelineMediaClip[];
  transitions: ClipTransition[];
  audioTimelineClips: TimelineMediaClip[];
  isProjectCompositionSelected: boolean;
  projectCamera: EditorMediaItem | null;
  layoutMode: LayoutMode;
  screenStyle: CSSProperties;
  cameraStyle: CSSProperties | null;
  cameraVideoStyle: CSSProperties;
  screenEditEnabled: boolean;
  cameraEditEnabled: boolean;
  snapOverlay: ViewportSnapOverlay;
  activeSubtitle: SubtitleSegment | null;
  subtitleStyle: SubtitleStyle;
  textOverlays: TextOverlay[];
  selectedTextOverlayId: string | null;
  watermark: Watermark | null;
  watermarkUrl: string | null;
  shapes: ShapeOverlay[];
  /** Recorded clicks (timeline time) and the Cursor tool's effect for them. */
  clickEffect?: { effect: import("../../shared/editor-domain").ClickEffect; color: string; clicks: Array<{ time: number; x: number; y: number }> } | null;
  /** A 9:16, 1:1 or 4:5 canvas and its layout; null for 16:9. */
  /** Clips on Video 2 and above. */
  overlayClips?: OverlayClipLayerProps;
  canvas?: {
    shape: CanvasShape;
    layout: CanvasLayout;
    safeAreas: boolean;
    editable: boolean;
    onFrame: (x: number, done: boolean) => void;
  } | null;
  /** Shortcut pills, drawn like callouts but not editable. */
  shortcutPills?: ShapeOverlay[];
  screenColor?: PreviewColor | null;
  shapesEditable: boolean;
  selectedShapeId: string | null;
  onShapeSelect: (id: string) => void;
  onShapeChange: (id: string, box: Pick<ShapeOverlay, "x" | "y" | "width" | "height">, done: boolean) => void;
  redactions: Redaction[];
  redactionsEditable: boolean;
  selectedRedactionId: string | null;
  onRedactionSelect: (id: string) => void;
  onRedactionChange: (id: string, box: Pick<Redaction, "x" | "y" | "width" | "height">, done: boolean) => void;
  lowerThird: LowerThird | null;
  currentTime: number;
  playing: boolean;
  currentFrame: number;
  totalFrames: number;
  duration: number;
  masterVolume: number;
  onMasterVolumeChange: (volume: number) => void;
  onTogglePlayback: () => void;
  onSeekFrame: (frame: number) => void;
  mainVideoRef: RefObject<HTMLVideoElement | null>;
  cameraRef: RefObject<HTMLVideoElement | null>;
  audioElsRef: MutableRefObject<Map<string, HTMLAudioElement>>;
  onScreenEditPointerDown: (
    event: ReactPointerEvent<HTMLElement>,
    mode: ScreenLayoutDragMode
  ) => void;
  onCameraEditPointerDown: (
    event: ReactPointerEvent<HTMLElement>,
    mode: ScreenLayoutDragMode
  ) => void;
  onMediaReady: () => void;
  onDuration: (duration: number | null) => void;
  onMediaDuration: (itemId: string, duration: number | null) => void;
  onScreenDimensions: (width: number, height: number) => void;
  onPreviewQualityChange: (quality: PreviewQuality) => void;
  onPreviewZoomChange: (zoom: number) => void;
  onSubtitleClick: (subtitleId: string) => void;
  onTextOverlayClick: (textOverlayId: string) => void;
  onTextOverlayMove: (textOverlayId: string, x: number, y: number) => void;
}) {
  const {
    elementRef: previewPanelRef,
    fullscreen: previewFullscreen,
    toggleFullscreen: togglePreviewFullscreen
  } = useElementFullscreen<HTMLElement>();
  const previewItem = props.previewItem;
  const activeTransition = getActiveTimelineTransition(
    props.videoTimelineClips,
    props.transitions,
    props.currentTime
  );
  const primaryRole = activeTransition
    ? props.currentTime < activeTransition.cutTime ? "outgoing" : "incoming"
    : null;
  const secondaryClip = activeTransition
    ? primaryRole === "outgoing" ? activeTransition.to : activeTransition.from
    : null;
  // Only "fade through black" wants a solid black backdrop. Crossfade, slide,
  // and wipe must composite over the frame's Style background so it stays
  // visible around a scaled screen instead of being replaced by black.
  const blackBackdrop = activeTransition?.transition.type === "fade-black";
  const canvas = props.canvas ?? null;
  // In a shaped canvas the viewport takes the preview zoom and the 16:9 frame fills its slot.
  const previewFrameStyle = {
    ...props.previewFrameStyle,
    "--preview-zoom": canvas ? 1 : props.previewZoom
  } as CSSProperties;
  const cameraOffstage = Boolean(canvas && !(canvas.layout.screen === "fit" && canvas.layout.camera === "bubble"));
  const brandLayers = (
    <>
      <WatermarkLayer watermark={props.watermark} url={props.watermarkUrl} />
      <LowerThirdLayer lowerThird={props.lowerThird} currentTime={props.currentTime} />
    </>
  );
  const wrapCanvas = (frame: ReactNode) => canvas ? (
    <CanvasViewport
      shape={canvas.shape}
      layout={canvas.layout}
      currentTime={props.currentTime}
      zoom={props.previewZoom}
      mainVideoRef={props.mainVideoRef}
      cameraRef={props.cameraRef}
      showCamera={Boolean(props.projectCamera) && props.isProjectCompositionSelected}
      safeAreas={canvas.safeAreas}
      editable={canvas.editable}
      onFrame={canvas.onFrame}
      overlay={
        <>
          {brandLayers}
          <SubtitleOverlay
            subtitle={props.activeSubtitle}
            currentTime={props.currentTime}
            style={props.subtitleStyle}
            onClick={props.onSubtitleClick}
          />
        </>
      }
    >
      {frame}
    </CanvasViewport>
  ) : frame;

  return (
    <section
      className={`editor-preview order-3 relative flex min-h-0 min-w-0 flex-col overflow-hidden bg-[#0b0b0d] ${previewFullscreen ? "editor-preview--fullscreen" : ""}`}
      ref={previewPanelRef}
    >
      <div className="editor-preview-header flex h-11 flex-none items-center px-3">
        <PreviewQualityControl
          quality={props.previewQuality}
          onChange={props.onPreviewQualityChange}
        />
      </div>

      <div className="editor-preview-stage flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-auto bg-black p-4">
        {wrapCanvas(<div className={`editor-preview-frame ${props.previewClassName}`} style={previewFrameStyle}>
          {blackBackdrop ? (
            <span className="pointer-events-none absolute inset-0 z-0 bg-black" aria-hidden="true" />
          ) : null}
          {previewItem ? (
            <div
              className={`absolute inset-0 overflow-hidden ${blackBackdrop ? "bg-black" : ""}`}
              style={activeTransition && primaryRole
                ? getPreviewTransitionLayerStyle(
                    activeTransition.transition.type,
                    activeTransition.progress,
                    primaryRole
                  )
                : { zIndex: 1 }}
            >
              <PreviewContent
                screenColor={props.screenColor}
                item={previewItem}
                isProjectCompositionSelected={props.isProjectCompositionSelected}
                projectCamera={props.projectCamera}
                layoutMode={props.layoutMode}
                screenStyle={props.screenStyle}
                cameraStyle={props.cameraStyle}
                cameraVideoStyle={props.cameraVideoStyle}
                screenEditEnabled={props.screenEditEnabled && !activeTransition}
                cameraEditEnabled={props.cameraEditEnabled && !activeTransition}
                activeSubtitle={canvas ? null : props.activeSubtitle}
                subtitleStyle={props.subtitleStyle}
                cameraOffstage={cameraOffstage}
                currentTime={props.currentTime}
                previewQuality={props.previewQuality}
                mainVideoRef={props.mainVideoRef}
                cameraRef={props.cameraRef}
                onScreenEditPointerDown={props.onScreenEditPointerDown}
                onCameraEditPointerDown={props.onCameraEditPointerDown}
                onMediaReady={props.onMediaReady}
                onDuration={(nextDuration) => {
                  props.onDuration(nextDuration);
                  props.onMediaDuration(previewItem.id, nextDuration);
                }}
                onScreenDimensions={props.onScreenDimensions}
                onSubtitleClick={props.onSubtitleClick}
              />
            </div>
          ) : props.videoTimelineClips.length > 0 ? null : (
            <div className="grid size-full place-items-center">
              <span className="rounded-full bg-black/45 px-4 py-2 text-sm font-bold text-slate-200">
                Import media or record a screen.
              </span>
            </div>
          )}
          {activeTransition && secondaryClip && primaryRole ? (
            <PreviewTransitionLayer
              clip={secondaryClip}
              role={primaryRole === "outgoing" ? "incoming" : "outgoing"}
              type={activeTransition.transition.type}
              progress={activeTransition.progress}
              currentTime={props.currentTime}
              playing={props.playing}
              projectCamera={props.projectCamera}
              layoutMode={props.layoutMode}
              screenStyle={props.screenStyle}
              cameraStyle={props.cameraStyle}
              cameraVideoStyle={props.cameraVideoStyle}
              previewQuality={props.previewQuality}
              opaqueBackdrop={blackBackdrop}
            />
          ) : null}
          {!activeTransition && !(props.isProjectCompositionSelected && props.layoutMode === "camera-only") ? (
            <RedactionLayer
              redactions={props.redactions}
              currentTime={props.currentTime}
              screenStyle={props.screenStyle}
              videoRef={props.mainVideoRef}
              editable={props.redactionsEditable}
              selectedId={props.selectedRedactionId}
              onSelect={props.onRedactionSelect}
              onChange={props.onRedactionChange}
            />
          ) : null}
          {props.clickEffect && !activeTransition && !(props.isProjectCompositionSelected && props.layoutMode === "camera-only") ? (
            <ClickEffectLayer
              clicks={props.clickEffect.clicks}
              effect={props.clickEffect.effect}
              color={props.clickEffect.color}
              currentTime={props.currentTime}
              screenStyle={props.screenStyle}
            />
          ) : null}
          {props.overlayClips && props.overlayClips.clips.length > 0 ? (
            <OverlayClipLayer {...props.overlayClips} currentTime={props.currentTime} playing={props.playing} />
          ) : null}
          {canvas ? null : brandLayers}
          <ShapeOverlayLayer
            shapes={props.shapes}
            currentTime={props.currentTime}
            editable={props.shapesEditable}
            selectedId={props.selectedShapeId}
            onSelect={props.onShapeSelect}
            onChange={props.onShapeChange}
          />
          {props.shortcutPills?.length ? (
            <ShapeOverlayLayer
              shapes={props.shortcutPills}
              currentTime={props.currentTime}
              editable={false}
              selectedId={null}
              onSelect={() => undefined}
              onChange={() => undefined}
            />
          ) : null}
          <TextOverlayLayer
            overlays={props.textOverlays}
            currentTime={props.currentTime}
            selectedId={props.selectedTextOverlayId}
            onSelect={props.onTextOverlayClick}
            onMove={props.onTextOverlayMove}
          />
          <PreviewLayoutGrid overlay={props.snapOverlay} />
        </div>)}
      </div>

      <PreviewTransportBar
        playing={props.playing}
        currentFrame={props.currentFrame}
        totalFrames={props.totalFrames}
        currentTime={props.currentTime}
        duration={props.duration}
        masterVolume={props.masterVolume}
        fullscreen={previewFullscreen}
        onMasterVolumeChange={props.onMasterVolumeChange}
        onTogglePlayback={props.onTogglePlayback}
        onToggleFullscreen={() => void togglePreviewFullscreen()}
        onSeekFrame={props.onSeekFrame}
      />
      <TimelineAudioElements clips={props.audioTimelineClips} elementsRef={props.audioElsRef} onMediaDuration={props.onMediaDuration} />
    </section>
  );
}
