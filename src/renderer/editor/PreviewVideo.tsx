/**
 * Shared preview video renderer. High mode displays the source video directly;
 * Low mode keeps that decoder as the playback clock and paints a 640 px frame
 * to canvas, so quality changes never alter project media or timing.
 */
import { useCallback, useEffect, useRef } from "react";
import type {
  MutableRefObject,
  RefObject,
  VideoHTMLAttributes
} from "react";
import {
  lowQualityPreviewMaxEdge,
  type PreviewQuality
} from "./preview-quality";
import { ColorRenderer } from "./color-shader";
import type { ColorStages, CubeLut } from "../../shared/editor-domain";

/** Colour and looks for this video: drawn through a WebGL shader instead of the plain element. */
export type PreviewColor = {
  stages: ColorStages | null;
  lut: CubeLut | null;
  /** Before / after: the left half stays untouched. */
  compare: boolean;
  afterLabel: string;
};

type PreviewVideoProps = Omit<VideoHTMLAttributes<HTMLVideoElement>, "ref" | "color"> & {
  quality: PreviewQuality;
  videoRef: RefObject<HTMLVideoElement | null>;
  colorGrade?: PreviewColor | null;
};

export function PreviewVideo({
  quality,
  videoRef,
  className,
  style,
  src,
  colorGrade: color,
  ...videoProps
}: PreviewVideoProps) {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const colorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const colorRef = useRef(color);
  colorRef.current = color;
  const drawColorRef = useRef<(() => void) | null>(null);
  const colorOn = Boolean(color);

  const assignVideoRef = useCallback(
    (element: HTMLVideoElement | null) => {
      localVideoRef.current = element;
      (videoRef as MutableRefObject<HTMLVideoElement | null>).current = element;
    },
    [videoRef]
  );

  useEffect(() => {
    const video = localVideoRef.current;
    const canvas = canvasRef.current;
    if (quality !== "low" || colorOn || !video || !canvas) {
      return undefined;
    }

    let frameRequest: number | null = null;
    const drawFrame = () => {
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        return;
      }

      const sourceWidth = video.videoWidth;
      const sourceHeight = video.videoHeight;
      if (sourceWidth <= 0 || sourceHeight <= 0) {
        return;
      }

      const scale = Math.min(
        1,
        lowQualityPreviewMaxEdge / Math.max(sourceWidth, sourceHeight)
      );
      const width = Math.max(1, Math.round(sourceWidth * scale));
      const height = Math.max(1, Math.round(sourceHeight * scale));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      canvas.getContext("2d", { alpha: false })?.drawImage(video, 0, 0, width, height);
    };

    const requestNextFrame = () => {
      drawFrame();
      frameRequest = video.requestVideoFrameCallback(requestNextFrame);
    };

    frameRequest = video.requestVideoFrameCallback(requestNextFrame);
    video.addEventListener("loadeddata", drawFrame);
    video.addEventListener("seeked", drawFrame);
    video.addEventListener("timeupdate", drawFrame);
    drawFrame();

    return () => {
      if (frameRequest !== null) {
        video.cancelVideoFrameCallback(frameRequest);
      }
      video.removeEventListener("loadeddata", drawFrame);
      video.removeEventListener("seeked", drawFrame);
      video.removeEventListener("timeupdate", drawFrame);
    };
  }, [quality, src, colorOn]);

  // Colour: every decoded frame goes through the shader.
  useEffect(() => {
    const video = localVideoRef.current;
    const canvas = colorCanvasRef.current;
    if (!colorOn || !video || !canvas) return undefined;
    let renderer: ColorRenderer | null = null;
    try {
      renderer = ColorRenderer.create(canvas);
    } catch (error) {
      console.warn("Colour preview is unavailable:", error);
    }
    if (!renderer) return undefined;
    const draw = () => {
      const current = colorRef.current;
      if (!renderer || !current || video.videoWidth <= 0) return;
      const scale = quality === "low" ? Math.min(1, lowQualityPreviewMaxEdge / Math.max(video.videoWidth, video.videoHeight)) : 1;
      renderer.setLut(current.lut);
      renderer.draw(
        video,
        Math.max(1, Math.round(video.videoWidth * scale)),
        Math.max(1, Math.round(video.videoHeight * scale)),
        current.stages,
        current.compare ? 0.5 : null
      );
    };
    drawColorRef.current = draw;
    let frameRequest: number | null = null;
    const next = () => {
      draw();
      frameRequest = video.requestVideoFrameCallback(next);
    };
    frameRequest = video.requestVideoFrameCallback(next);
    video.addEventListener("loadeddata", draw);
    video.addEventListener("seeked", draw);
    draw();
    return () => {
      drawColorRef.current = null;
      if (frameRequest !== null) video.cancelVideoFrameCallback(frameRequest);
      video.removeEventListener("loadeddata", draw);
      video.removeEventListener("seeked", draw);
    };
  }, [colorOn, quality, src]);

  // A paused frame is redrawn when the colour changes.
  useEffect(() => {
    drawColorRef.current?.();
  }, [color]);

  return (
    <>
      <video
        {...videoProps}
        ref={assignVideoRef}
        className={className}
        style={{ ...style, opacity: quality === "low" || colorOn ? 0 : style?.opacity }}
        src={src}
      />
      {colorOn ? (
        <canvas ref={colorCanvasRef} className={className} style={style} aria-hidden="true" data-color-preview />
      ) : null}
      {color?.compare ? (
        <div className={`${className ?? ""} pointer-events-none`} style={{ ...style, background: "transparent" }} data-color-compare>
          <span className="absolute left-3 top-3 rounded-md bg-black/60 px-2 py-1 text-[11px] font-extrabold text-white">Before</span>
          <span className="absolute right-3 top-3 rounded-md bg-black/60 px-2 py-1 text-[11px] font-extrabold text-white">{`After · ${color.afterLabel}`}</span>
        </div>
      ) : null}
      {quality === "low" && !colorOn ? (
        <canvas
          ref={canvasRef}
          className={className}
          style={style}
          aria-hidden="true"
        />
      ) : null}
    </>
  );
}
