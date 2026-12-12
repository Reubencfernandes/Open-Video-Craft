/**
 * Floating recorder UI, as on the Recorder, RecorderStates and RecorderWindow
 * boards: expanded and minimized layouts, record/pause/stop controls, device
 * toggles with clear on and off states, device pickers and a dark list for
 * choosing what to record.
 */
import {
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  FolderOpen,
  LoaderCircle,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  Pause,
  Play,
  Square,
  StickyNote,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import type { SourceSummary } from "../../shared/types";
import appLogo from "../assets/app.png";
import { cx } from "../classNames";
import {
  cameraQualities,
  cameraQualityPresets,
  screenQualities,
  screenQualityPresets,
  type CameraQuality,
  type ScreenQuality
} from "./quality";
import { cameraBackgroundModes, type CameraBackgroundMode } from "./camera-background";
import { truncateLabel } from "./recorder-utils";
import type { DeviceOption, FloatingState } from "./types";

type RecorderViewProps = {
  compact: boolean;
  state: FloatingState;
  countdown: number;
  elapsedMs: number;
  errorMessage: string | null;
  systemAudioEnabled: boolean;
  sources: SourceSummary[];
  selectedSourceId: string | null;
  baseDirectory: string | null;
  microphones: DeviceOption[];
  cameras: DeviceOption[];
  selectedMicId: string | null;
  selectedCameraId: string | null;
  selectedCameraLabel: string;
  micEnabled: boolean;
  cameraEnabled: boolean;
  cameraPreviewStream: MediaStream | null;
  screenQuality: ScreenQuality;
  cameraQuality: CameraQuality;
  canStart: boolean;
  onSetCompactMode: (compact: boolean) => void;
  onMinimizeWindow: () => void;
  onDismissError: () => void;
  onToggleSystemAudio: () => void;
  onClose: () => void;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onCancelRecording: () => void;
  onPauseRecording: () => void;
  onResumeRecording: () => void;
  onChooseFolder: () => void;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onMicChange: (deviceId: string | null) => void;
  onCameraChange: (deviceId: string | null) => void;
  onSourceChange: (sourceId: string) => void;
  onScreenQualityChange: (quality: ScreenQuality) => void;
  onCameraQualityChange: (quality: CameraQuality) => void;
  /** Blur or replace what is behind you on camera. */
  cameraBackground?: CameraBackgroundControl;
  /** The floating notes that screen capture skips. */
  speakerNotes?: { open: boolean; onToggle: () => void };
  /** Shown only when key combos can be recorded at all; off by default. */
  shortcuts?: { on: boolean; onToggle: () => void };
};

export type CameraBackgroundControl = {
  mode: CameraBackgroundMode;
  caption: string;
  tone: "normal" | "error";
  available: boolean;
  hasImage: boolean;
  onChange: (mode: CameraBackgroundMode) => void;
  onChooseImage: (file: File) => void;
};

const cameraBackgroundLabels: Record<CameraBackgroundMode, string> = { none: "None", blur: "Blur", image: "Image" };

/** The recording red used across the recorder: dot, Done and Stop. */
const recordingRed = "bg-[#ff3b3b]";

export function RecorderControllerView(props: RecorderViewProps) {
  if (props.compact) {
    return <CompactRecorderView {...props} />;
  }

  return <ExpandedRecorderView {...props} />;
}

function CompactRecorderView(props: RecorderViewProps) {
  const isRecordingActive = props.state === "recording" || props.state === "paused";
  const label = props.state === "paused"
    ? `Paused · ${formatElapsedTime(props.elapsedMs)}`
    : props.state === "recording"
      ? `Recording · ${formatElapsedTime(props.elapsedMs)}`
      : "Ready";

  return (
    <main className="grid size-full place-items-center bg-transparent">
      <div className="inline-flex h-full w-full items-center justify-between gap-3 rounded-full bg-[#0b0b0d]/95 py-0 pl-4 pr-2 font-bold text-white shadow-[0_18px_50px_rgb(0_0_0_/_0.48)] backdrop-blur-xl [-webkit-app-region:drag]">
        <button
          className="inline-flex min-w-0 flex-1 items-center gap-3 border-0 bg-transparent text-[13px] font-bold text-white [-webkit-app-region:no-drag]"
          type="button"
          onClick={() => props.onSetCompactMode(false)}
          aria-label="Restore recorder"
          title={isRecordingActive ? undefined : "Restore recorder"}
        >
          {/* The dot stays red while a take is open, paused or not. */}
          <span
            className={cx(
              "size-2.5 flex-none rounded-full bg-neutral-500 transition-colors duration-300",
              isRecordingActive && recordingRed,
              props.state === "recording" && "recorder-recording-dot"
            )}
          />
          <span className="truncate tabular-nums">{label}</span>
        </button>

        {isRecordingActive ? (
          <div className="inline-flex flex-none items-center gap-1.5 [-webkit-app-region:no-drag]">
            <button
              className="grid size-9 place-items-center rounded-full border-0 bg-white/[0.08] text-white transition-colors duration-200 hover:bg-white/[0.14]"
              type="button"
              onClick={props.state === "paused" ? props.onResumeRecording : props.onPauseRecording}
              aria-label={props.state === "paused" ? "Resume recording" : "Pause recording"}
            >
              {props.state === "paused" ? <Play size={16} fill="currentColor" /> : <Pause size={16} fill="currentColor" />}
            </button>
            <button
              className={cx("grid size-9 place-items-center rounded-full border-0 text-white transition-colors duration-200 hover:bg-[#ff5252]", recordingRed)}
              type="button"
              onClick={props.onStopRecording}
              aria-label="Stop recording"
            >
              <Square size={13} fill="currentColor" />
            </button>
          </div>
        ) : null}
      </div>
    </main>
  );
}

function ExpandedRecorderView(props: RecorderViewProps) {
  const isRecordingActive = props.state === "recording" || props.state === "paused";
  const dockCameraRecordingControls = isRecordingActive && props.cameraPreviewStream !== null;
  const showMicPicker = props.micEnabled && props.microphones.length > 1;
  const showCameraPicker = props.cameraEnabled && props.cameras.length > 1;

  return (
    <main className="grid size-full place-items-center bg-transparent">
      <section className="flex h-full w-full flex-col overflow-hidden rounded-2xl bg-[#0b0b0d] pb-3 text-white shadow-[0_24px_80px_rgb(0_0_0_/_0.55)]" data-recorder-controller>
        <div className="flex h-14 flex-none items-center justify-between px-4 [-webkit-app-region:drag]">
          <div className="inline-flex min-w-0 items-center gap-2.5">
            <img className="size-8 rounded-xl object-contain" src={appLogo} alt="" />
            <span className="grid min-w-0 leading-tight">
              <strong className="truncate text-[13px] font-extrabold">Open Video Craft</strong>
              <small className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-[#a3a3a3]">Screen recorder</small>
            </span>
          </div>
          <div className="inline-flex items-center gap-1 text-[#a3a3a3] [-webkit-app-region:no-drag]">
            <button
              className="grid size-8 place-items-center rounded-xl border-0 bg-transparent text-inherit transition-colors duration-200 hover:bg-white/[0.07] hover:text-white"
              type="button"
              aria-label="Minimize"
              title={isRecordingActive ? undefined : "Minimize to dock/taskbar"}
              onClick={props.onMinimizeWindow}
            >
              <Minimize2 size={18} />
            </button>
            <button
              className="grid size-8 place-items-center rounded-xl border-0 bg-transparent text-inherit transition-colors duration-200 hover:bg-white/[0.07] hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
              type="button"
              aria-label="Close"
              title={isRecordingActive ? "Stop or cancel recording before closing" : "Close"}
              onClick={props.onClose}
              disabled={!props.canStart}
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {props.errorMessage ? (
          <div
            className="recorder-state-enter relative mx-4 mb-3 flex flex-none items-start gap-2.5 rounded-xl bg-white/[0.05] py-3 pl-3 pr-11 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]"
            role="alert"
            data-recorder-error
          >
            <CircleAlert className="mt-px flex-none text-[#ff6b6b]" size={18} />
            <div className="min-w-0">
              <div className="text-[13px] font-bold leading-[18px] text-white">Recording issue</div>
              <p className="m-0 mt-0.5 text-xs font-medium leading-[18px] text-[#a3a3a3]">{props.errorMessage}</p>
            </div>
            <button
              className="absolute right-2 top-2 grid size-7 place-items-center rounded-lg border-0 bg-transparent text-[#a3a3a3] hover:bg-white/[0.07] hover:text-white"
              type="button"
              onClick={props.onDismissError}
              title="Dismiss"
              aria-label="Dismiss"
            >
              <X size={16} />
            </button>
          </div>
        ) : null}

        <RecorderBody {...props} />

        {dockCameraRecordingControls ? (
          <div className="flex-none px-3">
            <RecordingControls {...props} docked />
          </div>
        ) : (
          <>
            {isRecordingActive ? (
              <div className="mx-3 flex-none rounded-xl bg-white/[0.035] p-3 text-xs leading-[18px] text-[#d4d4d4]" data-recorder-summary>
                {describeRecordingSetup(props)}
              </div>
            ) : (
              <>
                <div className="mx-3 grid flex-none grid-cols-2 gap-2">
                  <RecorderSelect
                    label="Screen quality"
                    value={props.screenQuality}
                    options={screenQualities.map((quality) => ({
                      value: quality,
                      label: screenQualityPresets[quality].label
                    }))}
                    disabled={!props.canStart}
                    onChange={props.onScreenQualityChange}
                  />
                  <RecorderSelect
                    label="Camera quality"
                    value={props.cameraQuality}
                    options={cameraQualities.map((quality) => ({
                      value: quality,
                      label: cameraQualityPresets[quality].label
                    }))}
                    disabled={!props.canStart}
                    onChange={props.onCameraQualityChange}
                  />
                </div>

                {props.cameraEnabled && props.cameraBackground ? (
                  <CameraBackgroundPicker control={props.cameraBackground} disabled={!props.canStart} />
                ) : null}

                {showMicPicker || showCameraPicker ? (
                  <div className="mx-3 mt-2 grid flex-none grid-cols-2 gap-2" data-recorder-device-pickers>
                    {showMicPicker ? (
                      <RecorderSelect
                        label="Microphone"
                        value={props.selectedMicId ?? ""}
                        options={props.microphones.map((option) => ({ value: option.deviceId, label: option.label }))}
                        disabled={!props.canStart}
                        onChange={(value) => props.onMicChange(value || null)}
                      />
                    ) : <span />}
                    {showCameraPicker ? (
                      <RecorderSelect
                        label="Camera"
                        value={props.selectedCameraId ?? ""}
                        options={props.cameras.map((option) => ({ value: option.deviceId, label: option.label }))}
                        disabled={!props.canStart}
                        onChange={(value) => props.onCameraChange(value || null)}
                      />
                    ) : null}
                  </div>
                ) : null}

                {props.shortcuts ? (
                  <label className="mx-3 mt-2 flex flex-none cursor-pointer items-center justify-between gap-3 rounded-xl bg-white/[0.035] px-3 py-2 [-webkit-app-region:no-drag]" data-recorder-shortcuts>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-white">Record shortcuts</span>
                      <span className="block truncate text-[11px] text-[#8a8a8a]">Only combos with Ctrl, Alt or ⌘. Typing is never recorded.</span>
                    </span>
                    <input
                      className="size-4 flex-none accent-white"
                      type="checkbox"
                      checked={props.shortcuts.on}
                      disabled={!props.canStart}
                      onChange={props.shortcuts.onToggle}
                    />
                  </label>
                ) : null}

                <footer className={cx("grid flex-none gap-2 px-3 pt-2", props.speakerNotes ? "grid-cols-5" : "grid-cols-4")}>
                  <DeviceToggle
                    on={props.micEnabled}
                    icon={props.micEnabled ? <Mic size={22} /> : <MicOff size={22} />}
                    label={props.micEnabled ? "Mic on" : "Mic off"}
                    disabled={!props.canStart}
                    onClick={props.onToggleMic}
                  />
                  <DeviceToggle
                    on={props.systemAudioEnabled}
                    icon={props.systemAudioEnabled ? <Volume2 size={22} /> : <VolumeX size={22} />}
                    label={props.systemAudioEnabled ? "System on" : "System off"}
                    title={props.systemAudioEnabled ? "System audio on" : "System audio off"}
                    disabled={!props.canStart}
                    onClick={props.onToggleSystemAudio}
                  />
                  <button
                    className="flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl border-0 bg-white/[0.045] px-1 py-1.5 text-[11px] font-extrabold text-[#d4d4d4] transition-colors duration-200 hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-45"
                    type="button"
                    onClick={props.onChooseFolder}
                    disabled={!props.canStart}
                    title={props.baseDirectory ?? "Choose project folder"}
                  >
                    <FolderOpen size={22} />
                    <span>{props.baseDirectory ? "Project set" : "Project"}</span>
                  </button>
                  <DeviceToggle
                    on={props.cameraEnabled}
                    icon={props.cameraEnabled ? <Video size={22} /> : <VideoOff size={22} />}
                    label={props.cameraEnabled ? truncateLabel(props.selectedCameraLabel) : "Camera off"}
                    disabled={!props.canStart}
                    onClick={props.onToggleCamera}
                  />
                  {props.speakerNotes ? (
                    <DeviceToggle
                      on={props.speakerNotes.open}
                      icon={<StickyNote size={22} />}
                      label={props.speakerNotes.open ? "Notes on" : "Notes off"}
                      title="Speaker notes: a floating note that only you can see"
                      disabled={false}
                      onClick={props.speakerNotes.onToggle}
                    />
                  ) : null}
                </footer>
              </>
            )}
          </>
        )}
      </section>
    </main>
  );
}

/** A footer device button: lit with an inset edge when on, dimmed when off. */
function DeviceToggle(props: {
  on: boolean;
  icon: ReactNode;
  label: string;
  title?: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={cx(
        "flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border-0 px-1 py-1.5 text-[11px] font-extrabold transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-45",
        props.on
          ? "bg-white/[0.08] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)] hover:bg-white/[0.11]"
          : "bg-white/[0.025] text-[#8a8a8a] hover:bg-white/[0.05] hover:text-[#a3a3a3]"
      )}
      type="button"
      aria-pressed={props.on}
      title={props.title ?? props.label}
      onClick={props.onClick}
      disabled={props.disabled}
    >
      {props.icon}
      <span className="max-w-full truncate">{props.label}</span>
    </button>
  );
}

/** "Screen 1080p · Mic and system audio on. Saving to the project folder." */
export function describeRecordingSetup(props: Pick<RecorderViewProps,
  "screenQuality" | "cameraQuality" | "micEnabled" | "systemAudioEnabled" | "cameraEnabled" | "baseDirectory" | "cameraBackground" | "shortcuts"
>): string {
  const screen = `Screen ${screenQualityPresets[props.screenQuality].label}`;
  const background = props.cameraBackground?.available && props.cameraBackground.mode === "blur"
    ? ", background blurred"
    : props.cameraBackground?.available && props.cameraBackground.mode === "image"
      ? ", image background"
      : "";
  const camera = props.cameraEnabled ? ` · Camera ${cameraQualityPresets[props.cameraQuality].label}${background}` : "";
  const audio = props.micEnabled && props.systemAudioEnabled
    ? "Mic and system audio on"
    : props.micEnabled
      ? "Mic on, system audio off"
      : props.systemAudioEnabled
        ? "System audio on, mic off"
        : "No audio";
  const keys = props.shortcuts?.on ? " · Keys on" : "";
  return `${screen}${camera} · ${audio}${keys}. Saving to the project folder.`;
}

/** None / Blur / Image for the camera, with what it does (or how it is going) underneath. */
function CameraBackgroundPicker(props: { control: CameraBackgroundControl; disabled: boolean }) {
  const { control } = props;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chooseImage = () => fileInputRef.current?.click();

  return (
    <div className={cx("mx-3 mt-2 flex-none rounded-xl bg-white/[0.035] px-3 py-2 [-webkit-app-region:no-drag]", props.disabled && "opacity-45")} data-camera-background>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-[#a3a3a3]">Camera background</span>
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-white/[0.05] p-0.5" role="radiogroup" aria-label="Camera background">
          {cameraBackgroundModes.map((mode) => {
            const on = control.mode === mode;
            return (
              <button
                key={mode}
                className={cx(
                  "h-7 min-w-14 rounded-md border-0 px-2.5 text-xs font-extrabold transition-colors disabled:cursor-not-allowed",
                  on ? "bg-white text-[#0b0b0d]" : "bg-transparent text-[#d4d4d4] hover:bg-white/[0.08] disabled:hover:bg-transparent"
                )}
                type="button"
                role="radio"
                aria-checked={on}
                data-camera-background-mode={mode}
                disabled={props.disabled || (mode !== "none" && !control.available)}
                onClick={() => {
                  if (mode === "image" && !control.hasImage) chooseImage();
                  else control.onChange(mode);
                }}
              >
                {cameraBackgroundLabels[mode]}
              </button>
            );
          })}
        </div>
      </div>
      <div className="mt-1 flex min-h-4 items-center gap-2 text-[11px] leading-4">
        <span
          className={cx("min-w-0 flex-1 truncate", control.tone === "error" ? "text-[#ff8a8a]" : "text-[#8a8a8a]")}
          title={control.caption}
          data-camera-background-caption
        >
          {control.caption}
        </span>
        {control.mode === "image" && control.available ? (
          <button
            className="flex-none border-0 bg-transparent p-0 text-[11px] font-bold text-[#d4d4d4] underline-offset-2 hover:text-white hover:underline disabled:cursor-not-allowed"
            type="button"
            disabled={props.disabled}
            onClick={chooseImage}
            data-camera-background-change-image
          >
            Change image
          </button>
        ) : null}
      </div>
      <input
        ref={fileInputRef}
        className="hidden"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) control.onChooseImage(file);
        }}
      />
    </div>
  );
}

function CameraPreview(props: { stream: MediaStream }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    video.srcObject = props.stream;
    void video.play().catch(() => undefined);

    return () => {
      video.srcObject = null;
    };
  }, [props.stream]);

  return (
    <video
      ref={videoRef}
      className="pointer-events-none absolute inset-0 size-full bg-black object-cover"
      autoPlay
      muted
      playsInline
      aria-label="Camera preview"
    />
  );
}

/**
 * Screens and windows in one dark list, grouped, the same on every platform
 * rather than the system pop-up menu.
 */
function CaptureSourcePicker(props: {
  sources: SourceSummary[];
  selectedSourceId: string | null;
  disabled: boolean;
  onChange: (sourceId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  const screens = props.sources.filter((source) => source.kind === "screen");
  const windows = props.sources.filter((source) => source.kind === "window");
  const ordered = [...screens, ...windows];
  const selected = props.sources.find((source) => source.id === props.selectedSourceId) ?? null;
  const unavailable = props.sources.length === 0;
  const disabled = props.disabled || unavailable;

  useEffect(() => {
    if (!open) return undefined;
    const closeOnOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", closeOnOutside);
    return () => window.removeEventListener("pointerdown", closeOnOutside);
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  function choose(sourceId: string) {
    props.onChange(sourceId);
    setOpen(false);
  }

  function onKeyDown(event: ReactKeyboardEvent) {
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      setOpen(false);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (!open) {
      setOpen(true);
      setActiveId(props.selectedSourceId ?? ordered[0]?.id ?? null);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      if (activeId) choose(activeId);
      return;
    }
    const index = ordered.findIndex((source) => source.id === activeId);
    const next = ordered[Math.max(0, Math.min(ordered.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))];
    if (next) setActiveId(next.id);
  }

  return (
    <div
      className="absolute inset-x-0 top-3 z-20 flex flex-col items-center px-3 [-webkit-app-region:no-drag]"
      ref={rootRef}
      onKeyDown={onKeyDown}
    >
      <button
        className="inline-flex max-w-[88%] items-center gap-2 whitespace-nowrap rounded-xl border-0 bg-black/65 py-1.5 pl-3 pr-2.5 text-white backdrop-blur-md disabled:cursor-not-allowed"
        type="button"
        aria-label="Screen or window to record"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        onClick={() => {
          setOpen((current) => !current);
          setActiveId(props.selectedSourceId);
        }}
      >
        <MonitorUp className="shrink-0 text-[#ff6d6d]" size={14} />
        <span className={cx("inline-flex h-8 min-w-0 items-center gap-2 text-xs font-bold", disabled && "opacity-55")}>
          <span className="min-w-0 truncate">{selected?.name ?? (unavailable ? "No source available" : "Choose a screen")}</span>
          <ChevronDown className="shrink-0 text-[#a3a3a3]" size={14} />
        </span>
      </button>
      {open ? (
        <div
          className="mt-1.5 max-h-[min(19rem,calc(100vh-11rem))] w-[248px] overflow-y-auto rounded-xl border border-white/10 bg-[#161618] p-1.5 shadow-[0_18px_40px_rgba(0,0,0,0.55)]"
          id={listId}
          role="listbox"
          aria-label="Screen or window to record"
          data-recorder-source-list
        >
          <SourceGroup title="Screens" sources={screens} selectedId={props.selectedSourceId} activeId={activeId} onChoose={choose} onHover={setActiveId} />
          <SourceGroup title="Windows" sources={windows} selectedId={props.selectedSourceId} activeId={activeId} onChoose={choose} onHover={setActiveId} />
        </div>
      ) : null}
    </div>
  );
}

function SourceGroup(props: {
  title: string;
  sources: SourceSummary[];
  selectedId: string | null;
  activeId: string | null;
  onChoose: (id: string) => void;
  onHover: (id: string) => void;
}) {
  if (props.sources.length === 0) return null;
  return (
    <div role="group" aria-label={props.title}>
      <div className="px-2.5 pb-1 pt-2 text-[9.5px] font-bold uppercase tracking-[0.12em] text-[#737373]">{props.title}</div>
      {props.sources.map((source) => {
        const selected = source.id === props.selectedId;
        return (
          <div
            key={source.id}
            className={cx(
              "flex h-[30px] cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 text-xs font-semibold text-white",
              selected ? "bg-[#ff4b4b]/[0.14]" : source.id === props.activeId ? "bg-white/[0.06]" : "hover:bg-white/[0.06]"
            )}
            role="option"
            aria-selected={selected}
            onPointerEnter={() => props.onHover(source.id)}
            onClick={() => props.onChoose(source.id)}
          >
            <span className="min-w-0 truncate">{source.name}</span>
            {selected ? <Check className="shrink-0 text-[#ff6b6b]" size={14} /> : null}
          </div>
        );
      })}
    </div>
  );
}

/** A labelled picker card: quality, microphone or camera. */
function RecorderSelect<T extends string>(props: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <label className={cx(
      "grid min-w-0 gap-0.5 rounded-xl bg-white/[0.035] px-3 py-2 text-[9.5px] font-bold uppercase tracking-[0.12em] text-[#a3a3a3] transition-colors hover:bg-white/[0.055] [-webkit-app-region:no-drag]",
      props.disabled && "opacity-45"
    )}>
      <span>{props.label}</span>
      <select
        className="themed-select w-full min-w-0 cursor-pointer truncate border-0 bg-transparent py-1 text-xs font-bold normal-case tracking-normal text-white outline-none disabled:cursor-not-allowed"
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.value as T)}
      >
        {props.options.map((option) => (
          <option key={option.value} value={option.value} className="bg-[#171719] text-white">
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function formatElapsedTime(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function getRecorderStatusText(props: RecorderViewProps): string {
  return props.state === "recording"
    ? "Recording in progress"
    : props.state === "paused"
      ? "Recording paused"
      : props.state === "countdown"
        ? `Starting in ${props.countdown}`
        : props.state === "processing"
          ? "Preparing your project"
          : props.state === "stopping"
            ? "Finishing recording"
            : props.state === "preparing"
              ? "Preparing capture"
              : props.state === "complete"
                ? "Recording saved"
                : "Ready to record";
}

function RecordingControls(props: RecorderViewProps & { docked?: boolean }) {
  const statusText = getRecorderStatusText(props);
  const paused = props.state === "paused";

  return (
    <div
      className={cx(
        "grid w-full justify-items-center gap-4 p-5",
        props.docked ? "rounded-2xl bg-[#0b0b0d]" : "rounded-3xl"
      )}
    >
      <div className="inline-flex items-center gap-2 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[#d4d4d4]">
        <span
          className={cx(
            "size-2.5 rounded-full transition-colors",
            paused ? "bg-[#737373]" : cx(recordingRed, "recorder-recording-dot")
          )}
        />
        {statusText}
      </div>
      <div className="text-5xl font-bold leading-none tracking-[-0.02em] tabular-nums" data-recorder-timer>
        {formatElapsedTime(props.elapsedMs)}
      </div>
      <div className="grid w-full grid-cols-3 gap-2">
        <button
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border-0 bg-white/[0.07] px-3 text-xs font-bold text-[#e5e5e5] transition-colors duration-200 hover:bg-white/[0.12]"
          type="button"
          onClick={paused ? props.onResumeRecording : props.onPauseRecording}
          aria-label={paused ? "Resume recording" : "Pause recording"}
        >
          {paused ? <Play size={15} /> : <Pause size={15} />}
          <span>{paused ? "Resume" : "Pause"}</span>
        </button>
        <button
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border-0 bg-white/[0.07] px-3 text-xs font-bold text-[#d4d4d4] transition-colors duration-200 hover:bg-white/[0.12]"
          type="button"
          onClick={props.onCancelRecording}
          aria-label="Cancel recording"
        >
          <X size={15} />
          <span>Cancel</span>
        </button>
        <button
          className={cx("inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border-0 px-3 text-xs font-bold text-white transition-colors duration-200 hover:bg-[#ff5252]", recordingRed)}
          type="button"
          onClick={props.onStopRecording}
          aria-label="Finish recording"
        >
          <CheckCircle2 size={15} />
          <span>Done</span>
        </button>
      </div>
    </div>
  );
}

function RecorderBody(props: RecorderViewProps) {
  const isRecordingActive = props.state === "recording" || props.state === "paused";
  const isBusy = ["preparing", "countdown", "processing", "stopping"].includes(props.state);
  const showCameraPreview = props.cameraPreviewStream !== null;

  const statusText = getRecorderStatusText(props);

  return (
    <div className="relative mx-4 mb-4 flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-hidden rounded-2xl px-4">
      {showCameraPreview ? (
        <>
          <CameraPreview stream={props.cameraPreviewStream!} />
          <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgb(0_0_0_/_0.5)_0%,rgb(0_0_0_/_0.12)_42%,rgb(0_0_0_/_0.56)_100%)]" />
        </>
      ) : null}

      <CaptureSourcePicker
        sources={props.sources}
        selectedSourceId={props.selectedSourceId}
        disabled={!props.canStart}
        onChange={props.onSourceChange}
      />

      <div
        className={cx(
          "recorder-state-enter z-10 flex w-full flex-col items-center gap-3",
          showCameraPreview && !isRecordingActive ? "absolute inset-x-0 bottom-4 px-4" : "relative"
        )}
        key={props.state}
      >
        {isRecordingActive ? (
          showCameraPreview ? null : <RecordingControls {...props} />
        ) : showCameraPreview ? (
          <button
            className="inline-flex h-12 items-center gap-3 rounded-full border border-white/15 bg-[#101012] py-1.5 pl-2 pr-5 text-white shadow-[0_12px_36px_rgb(0_0_0_/_0.42)] transition-colors duration-200 hover:bg-[#18181b] disabled:cursor-wait disabled:opacity-70"
            type="button"
            disabled={isBusy}
            onClick={props.onStartRecording}
            aria-label="Start recording"
            title="Start recording"
            data-recorder-start
          >
            <span className="grid size-9 place-items-center rounded-full border-2 border-white bg-[#dc2626] shadow-[0_0_0_4px_rgb(0_0_0_/_0.2)]">
              {props.state === "countdown" ? (
                <strong className="text-base">{props.countdown}</strong>
              ) : isBusy ? (
                <LoaderCircle className="animate-spin" size={18} />
              ) : null}
            </span>
            <strong className="text-sm font-extrabold">{isBusy ? statusText : "Start recording"}</strong>
          </button>
        ) : (
          <>
            <div className="grid size-[102px] place-items-center rounded-full shadow-[0_10px_30px_rgba(0,0,0,0.35)]">
              <button
                className="grid size-[102px] place-items-center rounded-full border-4 border-white bg-[#dc2626] text-white transition-colors duration-200 hover:bg-[#e53535] active:bg-[#b91c1c] disabled:cursor-wait disabled:opacity-70"
                type="button"
                disabled={isBusy}
                onClick={props.onStartRecording}
                aria-label="Start recording"
                title="Start recording"
                data-recorder-start
              >
                {props.state === "countdown" ? (
                  <strong className="text-3xl font-extrabold">{props.countdown}</strong>
                ) : isBusy ? (
                  <LoaderCircle className="animate-spin" size={26} />
                ) : null}
              </button>
            </div>
            <strong className="text-sm font-extrabold text-white">{statusText}</strong>
          </>
        )}
      </div>
    </div>
  );
}
