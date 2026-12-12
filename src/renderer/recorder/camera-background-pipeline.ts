/**
 * Puts the camera through its background effect, frame by frame. Frames come
 * straight from the camera track (MediaStreamTrackProcessor) and leave through
 * a generated track, so the effect keeps running while the recorder window is
 * minimised or hidden, where an animation-frame loop would pause. Until the
 * first mask is ready, and if the model cannot start, the camera passes
 * through unchanged.
 */
import { getCoverRect, getSegmentationSize, type CameraBackgroundMode } from "./camera-background";

export type CameraBackgroundStatus =
  | { kind: "idle" }
  | { kind: "loading"; progress: number | null }
  | { kind: "ready" }
  | { kind: "error"; message: string };

export type CameraBackgroundSource = { mode: CameraBackgroundMode; image: ImageBitmap | null };

type TrackProcessorConstructor = new (init: { track: MediaStreamTrack }) => {
  readable: ReadableStream<VideoFrame>;
};
type TrackGenerator = MediaStreamTrack & { writable: WritableStream<VideoFrame> };
type TrackGeneratorConstructor = new (init: { kind: "video" }) => TrackGenerator;

type WorkerResponse =
  | { id: number; type: "mask"; width: number; height: number; mask: Uint8ClampedArray<ArrayBuffer> }
  | { id: number; type: "progress"; value: number }
  | { id: number; type: "error"; message: string };

function getTrackTransforms(): { Processor: TrackProcessorConstructor; Generator: TrackGeneratorConstructor } | null {
  const scope = globalThis as unknown as {
    MediaStreamTrackProcessor?: TrackProcessorConstructor;
    MediaStreamTrackGenerator?: TrackGeneratorConstructor;
  };
  if (
    !scope.MediaStreamTrackProcessor ||
    !scope.MediaStreamTrackGenerator ||
    typeof OffscreenCanvas === "undefined" ||
    typeof VideoFrame === "undefined" ||
    typeof Worker === "undefined"
  ) {
    return null;
  }
  return { Processor: scope.MediaStreamTrackProcessor, Generator: scope.MediaStreamTrackGenerator };
}

export function canUseCameraBackground(): boolean {
  return getTrackTransforms() !== null;
}

// One worker for the whole recorder, so the model loads once however many
// times the camera is reopened.
let worker: Worker | null = null;
let nextRequestId = 0;
const pendingMasks = new Map<number, { resolve: (mask: ImageData) => void; reject: (error: Error) => void }>();
const progressListeners = new Set<(value: number) => void>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./camera-segmentation.worker.ts", import.meta.url), {
    type: "module",
    name: "open-video-craft-camera-background"
  });
  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const message = event.data;
    if (message.type === "progress") {
      progressListeners.forEach((listener) => listener(message.value));
      return;
    }
    const request = pendingMasks.get(message.id);
    if (!request) return;
    pendingMasks.delete(message.id);
    if (message.type === "mask") request.resolve(new ImageData(message.mask, message.width, message.height));
    else request.reject(new Error(message.message));
  };
  worker.onerror = (event) => {
    const error = new Error(event.message || "The background model stopped unexpectedly.");
    pendingMasks.forEach((request) => request.reject(error));
    pendingMasks.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function requestMask(pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number): Promise<ImageData> {
  const id = nextRequestId;
  nextRequestId += 1;
  return new Promise((resolve, reject) => {
    pendingMasks.set(id, { resolve, reject });
    getWorker().postMessage(
      { id, width, height, pixels, wasmBaseUrl: new URL(".", document.baseURI).href },
      [pixels.buffer]
    );
  });
}

function context2d(canvas: OffscreenCanvas, options?: CanvasRenderingContext2DSettings): OffscreenCanvasRenderingContext2D {
  const context = canvas.getContext("2d", options);
  if (!context) throw new Error("Could not draw the camera background.");
  return context;
}

/**
 * Returns a stream that shows the camera with its background changed. Stopping
 * the returned track (as the recorder does with every track it holds) also
 * releases the camera. `read` is called for every frame, so switching between
 * blur and an image takes effect at once.
 */
export function applyCameraBackground(
  camera: MediaStream,
  options: { read: () => CameraBackgroundSource; onStatus: (status: CameraBackgroundStatus) => void }
): MediaStream {
  const transforms = getTrackTransforms();
  const cameraTrack = camera.getVideoTracks()[0];
  if (!transforms || !cameraTrack) return camera;

  const processor = new transforms.Processor({ track: cameraTrack });
  const output = new transforms.Generator({ kind: "video" });
  const stopOutput = output.stop.bind(output);
  let stopped = false;
  let failed = false;
  let maskBusy = false;
  let mask: OffscreenCanvas | null = null;
  let sample: OffscreenCanvas | null = null;
  let surfaces: { frame: OffscreenCanvas; person: OffscreenCanvas; blur: OffscreenCanvas } | null = null;

  const report = (status: CameraBackgroundStatus) => {
    if (!stopped) options.onStatus(status);
  };
  const onProgress = (value: number) => {
    if (!mask && !failed) report({ kind: "loading", progress: value });
  };
  progressListeners.add(onProgress);

  function stop() {
    if (stopped) return;
    stopped = true;
    progressListeners.delete(onProgress);
    cameraTrack.stop();
    stopOutput();
  }
  output.stop = stop;
  // A camera unplugged mid-recording ends the output too, so the recorder's
  // "camera disconnected" warning still fires.
  cameraTrack.addEventListener("ended", () => {
    if (stopped) return;
    stop();
    output.dispatchEvent(new Event("ended"));
  }, { once: true });

  function sampleForMask(frame: VideoFrame) {
    if (maskBusy || failed || stopped) return;
    const size = getSegmentationSize(frame.displayWidth, frame.displayHeight);
    if (!sample || sample.width !== size.width || sample.height !== size.height) {
      sample = new OffscreenCanvas(size.width, size.height);
    }
    const context = context2d(sample, { willReadFrequently: true });
    context.drawImage(frame, 0, 0, size.width, size.height);
    const pixels = context.getImageData(0, 0, size.width, size.height).data;
    maskBusy = true;
    if (!mask) report({ kind: "loading", progress: null });
    requestMask(pixels, size.width, size.height).then((imageData) => {
      maskBusy = false;
      if (stopped) return;
      const first = !mask;
      if (!mask || mask.width !== imageData.width || mask.height !== imageData.height) {
        mask = new OffscreenCanvas(imageData.width, imageData.height);
      }
      context2d(mask).putImageData(imageData, 0, 0);
      if (first) report({ kind: "ready" });
    }).catch((error: unknown) => {
      maskBusy = false;
      failed = true;
      report({ kind: "error", message: error instanceof Error ? error.message : String(error) });
    });
  }

  function draw(frame: VideoFrame, source: CameraBackgroundSource, matte: OffscreenCanvas): VideoFrame {
    const width = frame.displayWidth;
    const height = frame.displayHeight;
    if (!surfaces || surfaces.frame.width !== width || surfaces.frame.height !== height) {
      surfaces = {
        frame: new OffscreenCanvas(width, height),
        person: new OffscreenCanvas(width, height),
        blur: new OffscreenCanvas(Math.max(8, Math.round(width / 12)), Math.max(8, Math.round(height / 12)))
      };
    }
    const target = context2d(surfaces.frame, { alpha: false });
    target.imageSmoothingEnabled = true;
    target.imageSmoothingQuality = "high";

    if (source.mode === "image" && source.image) {
      const rect = getCoverRect(source.image.width, source.image.height, width, height);
      target.drawImage(source.image, rect.x, rect.y, rect.width, rect.height);
    } else {
      // A tiny, slightly enlarged copy scaled back up: a strong, cheap blur
      // whose edges don't fade to black.
      const blur = context2d(surfaces.blur, { alpha: false });
      const pad = 2;
      blur.filter = "blur(1.5px)";
      blur.drawImage(frame, -pad, -pad, surfaces.blur.width + pad * 2, surfaces.blur.height + pad * 2);
      target.drawImage(surfaces.blur, 0, 0, width, height);
    }

    const person = context2d(surfaces.person);
    person.imageSmoothingEnabled = true;
    person.imageSmoothingQuality = "high";
    person.globalCompositeOperation = "copy";
    // The mask is a fraction of the frame's size: feather it so its edge
    // doesn't step when scaled up.
    person.filter = `blur(${Math.max(1, Math.round(width / 480))}px)`;
    person.drawImage(matte, 0, 0, width, height);
    person.filter = "none";
    person.globalCompositeOperation = "source-in";
    person.drawImage(frame, 0, 0, width, height);
    person.globalCompositeOperation = "source-over";
    target.drawImage(surfaces.person, 0, 0);

    return new VideoFrame(surfaces.frame, { timestamp: frame.timestamp ?? 0 });
  }

  void (async () => {
    const reader = processor.readable.getReader();
    const writer = output.writable.getWriter();
    try {
      while (!stopped) {
        const { value: frame, done } = await reader.read();
        if (done || !frame) break;
        if (stopped) {
          frame.close();
          break;
        }
        const source = options.read();
        if (source.mode !== "none") sampleForMask(frame);
        if (source.mode === "none" || !mask || failed) {
          // Written frames are closed by the generator.
          await writer.write(frame);
          continue;
        }
        let next: VideoFrame;
        try {
          next = draw(frame, source, mask);
        } catch (error) {
          failed = true;
          report({ kind: "error", message: error instanceof Error ? error.message : String(error) });
          await writer.write(frame);
          continue;
        }
        frame.close();
        await writer.write(next);
      }
    } catch {
      // The camera or the output closed.
    } finally {
      void reader.cancel().catch(() => undefined);
      void writer.close().catch(() => undefined);
    }
  })();

  return new MediaStream([output]);
}
