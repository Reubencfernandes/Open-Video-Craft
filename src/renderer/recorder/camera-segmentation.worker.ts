/**
 * Dedicated worker that owns the person segmentation model (MODNet) for the
 * recorder's camera background. It takes small RGBA frames and returns a mask
 * whose alpha is the person. The model downloads once, then runs offline.
 */
import * as transformers from "@huggingface/transformers";
import { cameraBackgroundModel, toMaskPixels, toModelInput } from "./camera-background";

type SegmentRequest = {
  id: number;
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  wasmBaseUrl: string;
};

type ModelOutput = Record<string, { data: ArrayLike<number> } | undefined>;
type SegmentationModel = (inputs: Record<string, unknown>) => Promise<ModelOutput>;

type ModelDownloadProgress = { status?: string; file?: string; loaded?: number; total?: number };

let cachedModel: Promise<SegmentationModel> | null = null;

transformers.env.allowLocalModels = false;

self.onmessage = (event: MessageEvent<SegmentRequest>) => {
  void segment(event.data);
};

async function segment(request: SegmentRequest): Promise<void> {
  try {
    const wasmBackend = transformers.env.backends?.onnx?.wasm;
    if (wasmBackend) {
      wasmBackend.wasmPaths = request.wasmBaseUrl;
      wasmBackend.numThreads = 1;
    }
    cachedModel ??= loadModel().catch((error) => {
      cachedModel = null;
      throw error;
    });
    const model = await cachedModel;
    const { width, height } = request;
    const input = new transformers.Tensor("float32", toModelInput(request.pixels, width, height), [1, 3, height, width]);
    const result = await model({ input });
    const matte = result.output ?? Object.values(result).find(Boolean);
    if (!matte) throw new Error("The background model returned no mask.");
    const mask = toMaskPixels(matte.data, width, height);
    self.postMessage({ id: request.id, type: "mask", width, height, mask }, { transfer: [mask.buffer] });
  } catch (error) {
    self.postMessage({
      id: request.id,
      type: "error",
      message: error instanceof Error ? error.message : String(error)
    });
  }
}

async function loadModel(): Promise<SegmentationModel> {
  const progress_callback = createDownloadProgressReporter((value) =>
    self.postMessage({ id: -1, type: "progress", value })
  );
  const attempts: Record<string, unknown>[] = [];
  if ((navigator as Navigator & { gpu?: unknown }).gpu) attempts.push({ device: "webgpu", dtype: "fp32" });
  attempts.push({ device: "wasm", dtype: "q8" }, { device: "wasm", dtype: "fp32" });
  let lastError: unknown = null;
  for (const options of attempts) {
    try {
      const model = await transformers.AutoModel.from_pretrained(cameraBackgroundModel, { ...options, progress_callback });
      return model as unknown as SegmentationModel;
    } catch (error) {
      // Unsupported adapters or a missing quantised file fall through to the next option.
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Could not load the background model.");
}

function createDownloadProgressReporter(onProgress: (value: number) => void) {
  const bytesByFile = new Map<string, { loaded: number; total: number }>();
  let lastShown = 0;
  return (event: unknown) => {
    if (!event || typeof event !== "object") return;
    const { status, file, loaded, total } = event as ModelDownloadProgress;
    if (!file) return;
    if (status === "progress" && typeof loaded === "number" && typeof total === "number" && total > 0) {
      bytesByFile.set(file, { loaded, total });
    } else if (status === "done") {
      const entry = bytesByFile.get(file);
      if (entry) bytesByFile.set(file, { loaded: entry.total, total: entry.total });
    } else {
      return;
    }
    const values = [...bytesByFile.values()];
    const totalBytes = values.reduce((sum, entry) => sum + entry.total, 0);
    if (totalBytes <= 0) return;
    const loadedBytes = values.reduce((sum, entry) => sum + entry.loaded, 0);
    lastShown = Math.max(lastShown, Math.min(100, loadedBytes / totalBytes * 100));
    onProgress(lastShown);
  };
}
