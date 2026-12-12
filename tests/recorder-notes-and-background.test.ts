import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { getSpeakerNotesBounds } from "../src/main/speaker-notes-window";
import {
  describeCameraBackground,
  fitInside,
  getCoverRect,
  getSegmentationSize,
  parseCameraBackgroundSettings,
  toMaskPixels,
  toModelInput
} from "../src/renderer/recorder/camera-background";
import {
  describeRecordingSetup,
  RecorderControllerView,
  type CameraBackgroundControl
} from "../src/renderer/recorder/RecorderControllerView";

function renderRecorder(extra: Record<string, unknown>): string {
  const handler = vi.fn();
  return renderToStaticMarkup(createElement(RecorderControllerView, {
    compact: false,
    state: "ready",
    countdown: 3,
    elapsedMs: 0,
    errorMessage: null,
    systemAudioEnabled: false,
    sources: [],
    selectedSourceId: null,
    baseDirectory: null,
    microphones: [],
    cameras: [{ deviceId: "cam", label: "Desk camera" }],
    selectedMicId: null,
    selectedCameraId: "cam",
    selectedCameraLabel: "Desk camera",
    micEnabled: false,
    cameraEnabled: true,
    cameraPreviewStream: null,
    screenQuality: "source",
    cameraQuality: "720p",
    canStart: true,
    onSetCompactMode: handler,
    onMinimizeWindow: handler,
    onDismissError: handler,
    onToggleSystemAudio: handler,
    onClose: handler,
    onStartRecording: handler,
    onStopRecording: handler,
    onCancelRecording: handler,
    onPauseRecording: handler,
    onResumeRecording: handler,
    onChooseFolder: handler,
    onToggleMic: handler,
    onToggleCamera: handler,
    onMicChange: handler,
    onCameraChange: handler,
    onSourceChange: handler,
    onScreenQualityChange: handler,
    onCameraQualityChange: handler,
    ...extra
  }));
}

const blur: CameraBackgroundControl = {
  mode: "blur",
  caption: describeCameraBackground("blur"),
  tone: "normal",
  available: true,
  hasImage: false,
  onChange: () => undefined,
  onChooseImage: () => undefined
};

describe("camera background helpers", () => {
  it("reads saved settings safely", () => {
    expect(parseCameraBackgroundSettings(null)).toEqual({ mode: "none", image: null });
    expect(parseCameraBackgroundSettings("not json")).toEqual({ mode: "none", image: null });
    expect(parseCameraBackgroundSettings(JSON.stringify({ mode: "blur" }))).toEqual({ mode: "blur", image: null });
    // An image mode without a usable image falls back to none; only data: images are kept.
    expect(parseCameraBackgroundSettings(JSON.stringify({ mode: "image", image: "https://x/y.png" }))).toEqual({ mode: "none", image: null });
    expect(parseCameraBackgroundSettings(JSON.stringify({ mode: "image", image: "data:image/jpeg;base64,AA" })))
      .toEqual({ mode: "image", image: "data:image/jpeg;base64,AA" });
    expect(parseCameraBackgroundSettings(JSON.stringify({ mode: "sparkles" })).mode).toBe("none");
  });

  it("shrinks frames to model sizes that are multiples of 32", () => {
    expect(getSegmentationSize(1280, 720)).toEqual({ width: 256, height: 160 });
    expect(getSegmentationSize(720, 1280)).toEqual({ width: 160, height: 256 });
    expect(getSegmentationSize(640, 640)).toEqual({ width: 256, height: 256 });
    expect(getSegmentationSize(4000, 200)).toEqual({ width: 256, height: 64 });
  });

  it("turns pixels into planar model input and the matte back into mask pixels", () => {
    const rgba = [255, 0, 127.5, 255, 0, 255, 255, 255];
    expect(Array.from(toModelInput(rgba, 2, 1))).toEqual([1, -1, -1, 1, 0, 1]);
    expect(Array.from(toMaskPixels([0, 0.5, 2, Number.NaN], 4, 1).filter((_, index) => index % 4 === 3)))
      .toEqual([0, 128, 255, 0]);
  });

  it("covers the frame with a background image and fits picked images", () => {
    expect(getCoverRect(1000, 1000, 1280, 720)).toEqual({ x: 0, y: -280, width: 1280, height: 1280 });
    expect(getCoverRect(1920, 1080, 1280, 720)).toEqual({ x: 0, y: 0, width: 1280, height: 720 });
    expect(fitInside(4000, 3000, 1280)).toEqual({ width: 1280, height: 960 });
    expect(fitInside(800, 600, 1280)).toEqual({ width: 800, height: 600 });
  });
});

describe("recorder notes and camera background controls", () => {
  it("places the notes in the top right of the work area", () => {
    expect(getSpeakerNotesBounds({ x: 0, y: 0, width: 1920, height: 1040 })).toEqual({ x: 1596, y: 24, width: 300, height: 240 });
    expect(getSpeakerNotesBounds({ x: 1920, y: 0, width: 1280, height: 680 })).toEqual({ x: 2876, y: 24, width: 300, height: 240 });
    expect(getSpeakerNotesBounds({ x: 0, y: 0, width: 220, height: 160 })).toEqual({ x: -4, y: 24, width: 200, height: 140 });
  });

  it("shows None, Blur and Image for the camera with what each does", () => {
    const html = renderRecorder({ cameraBackground: blur });
    expect(html).toContain("Camera background");
    expect(html).toMatch(/data-camera-background-mode="blur"[^>]*>Blur/);
    expect(html).toMatch(/aria-checked="true"[^>]*data-camera-background-mode="blur"/);
    expect(html).toContain("Blurs everything behind you. Runs on this computer.");
    expect(html).not.toContain("data-camera-background-change-image");
    expect(renderRecorder({ cameraBackground: { ...blur, mode: "image", hasImage: true } })).toContain("Change image");
  });

  it("hides the picker with the camera off and disables effects where they can't run", () => {
    expect(renderRecorder({ cameraBackground: blur, cameraEnabled: false })).not.toContain("data-camera-background");
    const html = renderRecorder({ cameraBackground: { ...blur, mode: "none", available: false, caption: "Not available on this computer." } });
    expect(html).toMatch(/disabled=""[^>]*data-camera-background-mode="blur"|data-camera-background-mode="blur"[^>]*disabled=""/);
    expect(html).toContain("Not available on this computer.");
  });

  it("adds a Notes toggle to the footer", () => {
    const html = renderRecorder({ speakerNotes: { open: true, onToggle: () => undefined } });
    expect(html).toContain("grid-cols-5");
    expect(html).toMatch(/aria-pressed="true"[^>]*>.*?Notes on/);
    expect(renderRecorder({ speakerNotes: { open: false, onToggle: () => undefined } })).toContain("Notes off");
  });

  it("mentions the camera background in the recording summary", () => {
    const base = {
      screenQuality: "source" as const,
      cameraQuality: "720p" as const,
      micEnabled: true,
      systemAudioEnabled: false,
      cameraEnabled: true,
      baseDirectory: null
    };
    expect(describeRecordingSetup({ ...base, cameraBackground: blur })).toContain("Camera 720p, background blurred");
    expect(describeRecordingSetup({ ...base, cameraBackground: { ...blur, mode: "image" } })).toContain(", image background");
    expect(describeRecordingSetup({ ...base, cameraBackground: { ...blur, available: false } })).not.toContain("background");
  });
});
