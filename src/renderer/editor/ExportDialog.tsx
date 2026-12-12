/**
 * Export dialog, as on the Export board: choose settings (preset, format,
 * resolution, frame rate, quality, shape, subtitles, range, thumbnail, where
 * to save) with a live size and time estimate, then watch it render. The
 * finished state is ExportFinishedCard, shown once the dialog has closed.
 */
import { Check, Clock3, Download, Eye, Info, LoaderCircle, Volume1, X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { cx } from "../classNames";
import { useModalDialog } from "../useModalDialog";
import type { ExportProgress } from "../../shared/types";
import {
  describeEstimate,
  describeFolder,
  describeOutput,
  describeRange,
  exportPresetLabels,
  exportPresetOrder,
  formatClock,
  formatSpokenDuration,
  matchExportPreset,
  outputFrameRate,
  getExportShapes,
  toggleExportShape
} from "./export-settings";
import type { ExportPresetId, ExportSettings } from "./export-settings";
import { ExportPresetLogo } from "./ExportPresetLogo";
import type { ExportRun } from "./useEditorExport";

export interface ExportDialogProps {
  settings: ExportSettings;
  hasSubtitles: boolean;
  /** The original and each translation; the language choice only shows with more than one. */
  subtitleLanguages?: Array<{ code: string | null; name: string }>;
  subtitleLanguage?: string | null;
  onSubtitleLanguage?: (code: string | null) => void;
  selectionAvailable: boolean;
  range: { start: number; end: number };
  rangeFromSelection: boolean;
  outputDuration: number;
  fileName: string;
  folder: string | null;
  exporting: boolean;
  exportProgress: ExportProgress | null;
  exportRun: ExportRun | null;
  previewFrameAt: (outputSeconds: number) => { url: string; time: number } | null;
  onClose: () => void;
  onCancelExport: () => void;
  onExport: () => void;
  onChangeSettings: (patch: Partial<ExportSettings>) => void;
  onApplyPreset: (preset: ExportPresetId) => void;
  onChangeSaveTarget: () => void;
  /** Chapters in the project; the chapter options only show when there are some. */
  chapterCount?: number;
  /** Hidden areas whose contents show just outside their time range. */
  privacyCheck?: PrivacyCheck | null;
}

/** Checks before export: hidden areas that show, and a quiet voice. */
export type PrivacyCheck = {
  running: boolean;
  runningLabel?: string;
  warnings: Array<{
    key: string;
    title: string;
    detail: string;
    fixLabel: string;
    onFix: () => void;
    onShow: () => void;
    /** Defaults to "Show me". */
    showLabel?: string;
    icon?: "eye" | "volume";
  }>;
};

function PrivacyCheckNotes(props: { check: PrivacyCheck }) {
  if (props.check.running && props.check.warnings.length === 0) {
    return (
      <div className="flex items-center gap-2.5 text-xs text-[#a3a3a3]" data-export-privacy-check="running">
        <LoaderCircle className="shrink-0 animate-spin" size={15} /> {props.check.runningLabel ?? "Checking hidden areas…"}
      </div>
    );
  }
  if (props.check.warnings.length === 0) return null;
  return (
    <div className="grid gap-2" data-export-privacy-check="warnings">
      {props.check.warnings.map((warning) => (
        <div className="flex items-start gap-3 rounded-xl bg-white/[0.04] p-4 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]" key={warning.key} data-export-warning={warning.key}>
          {warning.icon === "volume"
            ? <Volume1 className="shrink-0 text-[#f59e0b]" size={20} />
            : <Eye className="shrink-0 text-[#f59e0b]" size={20} />}
          <div className="min-w-0">
            <div className="text-[13.5px] font-bold">{warning.title}</div>
            <div className="mt-1 text-[12.5px] leading-[19px] text-[#a3a3a3]">{warning.detail}</div>
            <div className="mt-3 flex gap-2">
              <button
                className="inline-flex h-[34px] items-center rounded-lg bg-white px-3 text-[12.5px] font-extrabold text-black transition-colors hover:bg-neutral-200"
                type="button"
                onClick={warning.onFix}
              >
                {warning.fixLabel}
              </button>
              <button
                className="inline-flex h-[34px] items-center rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition-colors hover:bg-white/[0.1]"
                type="button"
                onClick={warning.onShow}
              >
                {warning.showLabel ?? "Show me"}
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ExportDialog(props: ExportDialogProps) {
  const dialogRef = useModalDialog<HTMLElement>({
    open: true,
    onClose: props.onClose,
    closeDisabled: props.exporting
  });
  return (
    <div
      className="fixed inset-0 z-[80] grid place-items-center bg-black/50 backdrop-blur-[10px]"
      role="presentation"
    >
      <section
        className={cx(
          "grid max-h-[calc(100vh-2rem)] overflow-y-auto rounded-2xl bg-[#141416] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)] outline-none",
          props.exporting ? "w-[min(94vw,560px)] gap-4 p-5" : "w-[min(94vw,600px)] gap-[18px] p-6"
        )}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={props.exporting ? "Export video in progress" : "Export video"}
        data-export-stage={props.exporting ? "exporting" : "settings"}
      >
        {props.exporting ? <ExportingView {...props} /> : <SettingsView {...props} />}
      </section>
    </div>
  );
}

function CheckboxRow(props: { checked: boolean; label: string; onChange: (checked: boolean) => void }) {
  return (
    <button
      className="flex items-center gap-2.5 self-start p-0 text-left text-[13px] font-semibold text-[#f5f5f5]"
      type="button"
      role="checkbox"
      aria-checked={props.checked}
      onClick={() => props.onChange(!props.checked)}
    >
      <span
        className={cx(
          "grid size-[18px] flex-none place-items-center rounded-[5px] border-[1.5px] border-[#a3a3a3] text-[#111827]",
          props.checked ? "border-white bg-white" : "bg-transparent"
        )}
      >
        {props.checked ? <Check size={13} strokeWidth={3} /> : null}
      </span>
      {props.label}
    </button>
  );
}

function SettingsView(props: ExportDialogProps) {
  const { settings } = props;
  const preset = matchExportPreset(settings);
  const video = settings.format !== "mp3";
  const gif = settings.format === "gif";
  const manyLanguages = (props.subtitleLanguages?.length ?? 0) > 1;
  const canCarryTracks = settings.format === "mp4" || settings.format === "mov" || settings.format === "webm";
  const set = props.onChangeSettings;
  const exportShapes = getExportShapes(settings);
  return (
    <>
      <div className="flex items-center justify-between">
        <h2 className="m-0 text-lg font-extrabold">Export video</h2>
        <button
          className="grid size-8 place-items-center rounded-lg text-[#a3a3a3] transition-colors hover:bg-white/[0.06] hover:text-white"
          type="button"
          aria-label="Close"
          onClick={props.onClose}
        >
          <X size={18} />
        </button>
      </div>

      <Field label="Preset">
        <div className="grid grid-cols-5 gap-1.5">
          {exportPresetOrder.map((id) => {
            const on = preset === id;
            return (
              <button
                key={id}
                className={cx(
                  "grid min-w-0 content-start justify-items-start gap-[9px] rounded-[10px] p-2.5 text-left transition-colors",
                  on ? "bg-white text-[#111827]" : "bg-white/[0.05] text-[#e5e5e5] hover:bg-white/[0.08]"
                )}
                type="button"
                aria-pressed={on}
                data-export-preset={id}
                onClick={() => props.onApplyPreset(id)}
              >
                <ExportPresetLogo preset={id} />
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-extrabold">{exportPresetLabels[id].name}</span>
                  <span className={cx("mt-0.5 block truncate text-[11px]", on ? "text-[#4b5563]" : "text-[#8a8a8a]")}>
                    {exportPresetLabels[id].detail}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </Field>

      <Field label="Format">
        <Segmented
          label="Format"
          value={settings.format}
          onChange={(format) => set({ format })}
          options={[
            { value: "mp4", label: "MP4" },
            { value: "webm", label: "WEBM" },
            { value: "mov", label: "MOV" },
            { value: "gif", label: "GIF" },
            { value: "mp3", label: "Audio" }
          ]}
        />
      </Field>

      {video ? (
        <>
          <div className="grid grid-cols-[1.35fr_1fr] gap-3.5">
            <Field label="Resolution">
              <Segmented
                label="Resolution"
                value={settings.resolution}
                disabled={gif}
                onChange={(resolution) => set({ resolution })}
                options={[
                  { value: "720p", label: "720p" },
                  { value: "1080p", label: "1080p" },
                  { value: "1440p", label: "1440p" },
                  { value: "2160p", label: "4K" }
                ]}
              />
            </Field>
            <Field label="Frame rate">
              <Segmented
                label="Frame rate"
                value={settings.frameRate}
                disabled={gif}
                onChange={(frameRate) => set({ frameRate })}
                options={[
                  { value: 30, label: "30 fps" },
                  { value: 60, label: "60 fps" }
                ]}
              />
            </Field>
          </div>
          <div className="grid grid-cols-[1.35fr_1fr] gap-3.5">
            <Field label="Quality">
              <Segmented
                label="Quality"
                value={settings.quality}
                disabled={gif}
                onChange={(quality) => set({ quality })}
                options={[
                  { value: "small", label: "Smaller" },
                  { value: "balanced", label: "Balanced" },
                  { value: "best", label: "Best" }
                ]}
              />
            </Field>
            <Field label={exportShapes.length > 1 ? `Shapes · ${exportShapes.length} files` : "Shape"}>
              <div className="grid grid-cols-4 gap-1 rounded-lg bg-white/[0.05] p-1" role="group" aria-label="Shapes">
                {([["wide", "16:9"], ["tall", "9:16"], ["square", "1:1"], ["portrait", "4:5"]] as const).map(([shape, label]) => {
                  const on = exportShapes.includes(shape);
                  return (
                    <button
                      key={shape}
                      className={cx(
                        "h-8 min-w-0 truncate rounded-md px-1.5 text-xs font-extrabold transition-colors",
                        on ? "bg-white text-[#111827]" : "text-[#cbd5e1] hover:bg-white/[0.06] hover:text-white"
                      )}
                      type="button"
                      aria-pressed={on}
                      data-export-shape={shape}
                      disabled={settings.format === "mp3"}
                      onClick={() => set(toggleExportShape(settings, shape))}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </Field>
          </div>
          {props.hasSubtitles ? (
            <Field label="Subtitles">
              <Segmented
                label="Subtitles"
                value={settings.subtitleMode === "tracks" && !canCarryTracks ? "sidecar" : settings.subtitleMode}
                onChange={(subtitleMode) => set({ subtitleMode })}
                options={[
                  { value: "burn-in", label: manyLanguages ? "Burn in one" : "Burn in" },
                  { value: "sidecar", label: manyLanguages ? ".srt files" : "Separate file" },
                  { value: "tracks", label: settings.format === "webm" ? "WebM tracks" : settings.format === "mov" ? "MOV tracks" : "MP4 tracks", disabled: !canCarryTracks },
                  { value: "none", label: "None" }
                ]}
              />
              {manyLanguages && settings.subtitleMode === "burn-in" ? (
                <div className="mt-2" data-export-subtitle-language>
                  <Segmented
                    label="Language to burn in"
                    value={props.subtitleLanguage ?? "original"}
                    onChange={(code) => props.onSubtitleLanguage?.(code === "original" ? null : code)}
                    options={props.subtitleLanguages!.map((language) => ({ value: language.code ?? "original", label: language.name }))}
                  />
                </div>
              ) : manyLanguages ? (
                <p className="m-0 mt-1.5 text-[11.5px] leading-4 text-[#8a8a8a]">
                  {settings.subtitleMode === "none" ? "No subtitles in any language." : `${props.subtitleLanguages!.map((language) => language.name).join(", ")}: ${settings.subtitleMode === "sidecar" ? "one .srt file each" : "viewers pick one in their player"}.`}
                </p>
              ) : null}
            </Field>
          ) : null}
        </>
      ) : null}

      <Field label="Range">
        <Segmented
          label="Range"
          value={settings.range}
          onChange={(range) => set({ range })}
          options={[
            { value: "all", label: "Whole video" },
            { value: "selection", label: "Selection only", disabled: !props.selectionAvailable }
          ]}
        />
        <div className="text-[11.5px] text-[#8a8a8a]" data-export-range>
          {settings.range === "selection"
            ? describeRange(props.range, props.rangeFromSelection) + (props.rangeFromSelection ? "" : ", from your trim")
            : props.selectionAvailable
              ? describeRange(props.range, false)
              : `${describeRange(props.range, false)}. Drag across the timeline to export only part of it.`}
        </div>
      </Field>

      {gif ? (
        <div className="flex items-start gap-2.5 text-xs leading-[18px] text-[#d4d4d4]" data-export-gif-note>
          <Info className="mt-px shrink-0 text-[#F59E0B]" size={16} />
          <span>
            GIFs are 480 px at 15 fps, with no sound.
            {props.outputDuration > 20 ? " GIFs get big fast. Pick “Selection only” and keep it under 20 s." : ""}
          </span>
        </div>
      ) : null}

      {video ? (
        <CheckboxRow
          checked={settings.thumbnail}
          label="Also save a thumbnail (PNG)"
          onChange={(thumbnail) => set({ thumbnail })}
        />
      ) : null}

      {(props.chapterCount ?? 0) > 0 ? (
        <div className="grid gap-2.5" data-export-chapters>
          {video && !gif ? (
            <CheckboxRow
              checked={settings.chapters}
              label={`Put ${props.chapterCount} ${props.chapterCount === 1 ? "chapter" : "chapters"} in the ${settings.format.toUpperCase()}`}
              onChange={(chapters) => set({ chapters })}
            />
          ) : null}
          <CheckboxRow
            checked={settings.chaptersText}
            label="Save chapters.txt for the YouTube description"
            onChange={(chaptersText) => set({ chaptersText })}
          />
        </div>
      ) : null}

      {props.privacyCheck ? <PrivacyCheckNotes check={props.privacyCheck} /> : null}

      <Field label="Save as">
        <div className="flex gap-2">
          <div className="flex h-10 w-full min-w-0 items-center rounded-xl border border-white/[0.08] bg-white/[0.055] px-3 text-[12.5px] font-semibold">
            <span className="min-w-0 truncate" data-export-file>{props.fileName}</span>
          </div>
          <button
            className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition-colors hover:bg-white/[0.1]"
            type="button"
            onClick={props.onChangeSaveTarget}
          >
            Change
          </button>
        </div>
        <div className="truncate text-[11.5px] text-[#8a8a8a]" data-export-folder>
          {props.folder ? describeFolder(props.folder) : "You’ll pick a folder when you export"}
        </div>
      </Field>

      <div className="h-px bg-white/[0.08]" />

      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-[#d4d4d4]" data-export-estimate>
          <Clock3 className="shrink-0 text-[#a3a3a3]" size={16} />
          <span className="truncate">{describeEstimate(settings, props.outputDuration)}</span>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            className="inline-flex h-[38px] items-center rounded-lg px-3 text-[12.5px] font-semibold text-[#d4d4d4] transition-colors hover:bg-white/[0.06] hover:text-white"
            type="button"
            onClick={props.onClose}
          >
            Cancel
          </button>
          <button
            className="inline-flex h-[38px] items-center gap-2 rounded-lg bg-white px-4 text-[13px] font-extrabold text-black transition-colors hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-55"
            type="button"
            onClick={props.onExport}
            disabled={props.outputDuration <= 0}
          >
            <Download size={16} />
            {exportShapes.length > 1 ? `Export ${exportShapes.length} files` : "Export"}
          </button>
        </div>
      </div>
    </>
  );
}

function ExportingView(props: ExportDialogProps) {
  const run = props.exportRun;
  const settings = run?.settings ?? props.settings;
  const duration = run?.outputDuration ?? props.outputDuration;
  const percent = Math.max(0, Math.min(100, props.exportProgress?.percent ?? 0));
  const position = duration * percent / 100;
  const fps = outputFrameRate(settings);
  const totalFrames = Math.max(1, Math.round(duration * fps));
  const audioOnly = settings.format === "mp3";
  const elapsedSeconds = run ? (Date.now() - run.startedAt) / 1000 : 0;
  const left = percent >= 3 && percent < 100 ? elapsedSeconds * (100 - percent) / percent : null;
  const preview = audioOnly ? null : props.previewFrameAt(Math.min(position, Math.max(0, duration - 0.05)));
  return (
    <>
      <div className="flex items-center justify-between">
        <strong className="text-[15px]">Export video</strong>
        <button className="grid size-8 place-items-center rounded-lg text-[#5f5f5f]" type="button" aria-label="Close" disabled>
          <X size={18} />
        </button>
      </div>
      <div className="flex items-center gap-4">
        <div className="relative h-[99px] w-[176px] flex-none overflow-hidden rounded-[10px] bg-black shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]">
          {preview ? <ExportPreviewFrame url={preview.url} time={preview.time} /> : null}
          <div className="absolute inset-0 bg-black/50" />
          <span aria-hidden="true" className="notification-spinner absolute left-1/2 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full" />
          <span className="absolute bottom-2 left-2 rounded-md bg-black/70 px-[7px] py-[3px] text-[11px] font-bold tabular-nums" data-export-position>
            {formatClock(position)} / {formatClock(duration)}
          </span>
        </div>
        <div className="grid min-w-0 gap-1.5">
          <strong className="truncate text-sm font-bold">{run?.fileName ?? props.fileName}</strong>
          <span className="text-xs font-semibold text-[#a3a3a3]">{describeOutput(settings)}</span>
          <span className="text-xs font-semibold tabular-nums text-[#d4d4d4]" data-export-frames>
            {audioOnly
              ? "Encoding audio"
              : `Frame ${Math.round(totalFrames * percent / 100).toLocaleString("en-US")} of ${totalFrames.toLocaleString("en-US")}`}
          </span>
        </div>
      </div>
      <div className="grid gap-2 text-xs font-semibold text-[#d4d4d4]" aria-live="polite">
        <div className="flex justify-between gap-3">
          <span className="min-w-0 truncate">{props.exportProgress?.message ?? (audioOnly ? "Encoding audio…" : "Rendering video…")}</span>
          <span className="shrink-0 tabular-nums">
            {Math.round(percent)}%{left !== null ? ` · ${formatSpokenDuration(left)} left` : ""}
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-white transition-[width] duration-200" style={{ width: `${percent}%` }} />
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <button
          className="inline-flex h-[34px] items-center rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition-colors hover:bg-white/[0.1]"
          type="button"
          onClick={props.onCancelExport}
        >
          Cancel export
        </button>
        <button className="inline-flex h-[34px] items-center rounded-lg bg-white px-3 text-[12.5px] font-extrabold text-black opacity-55" type="button" disabled>
          Exporting…
        </button>
      </div>
    </>
  );
}

/** A still of the source at the moment being rendered; it follows the progress. */
function ExportPreviewFrame(props: { url: string; time: number }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const seek = () => {
      if (Math.abs(video.currentTime - props.time) > 0.25) video.currentTime = Math.max(0, props.time);
    };
    if (video.readyState >= 1) seek();
    else video.addEventListener("loadedmetadata", seek, { once: true });
    return () => video.removeEventListener("loadedmetadata", seek);
  }, [props.url, props.time]);
  return (
    <video
      ref={videoRef}
      className="absolute inset-0 size-full object-cover"
      src={props.url}
      muted
      playsInline
      preload="auto"
      aria-hidden="true"
    />
  );
}

function Field(props: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <span className="text-xs font-extrabold text-[#94a3b8]">{props.label}</span>
      {props.children}
    </div>
  );
}

function Segmented<T extends string | number>(props: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; disabled?: boolean }>;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div
      className={cx("grid gap-1 rounded-lg bg-white/[0.05] p-1", props.disabled && "opacity-50")}
      role="radiogroup"
      aria-label={props.label}
      aria-disabled={props.disabled || undefined}
      style={{ gridTemplateColumns: `repeat(${props.options.length}, minmax(0, 1fr))` }}
    >
      {props.options.map((option) => {
        const on = option.value === props.value;
        const disabled = props.disabled || option.disabled;
        return (
          <button
            key={String(option.value)}
            className={cx(
              "h-8 min-w-0 truncate rounded-md px-1.5 text-xs font-extrabold transition-colors",
              on ? "bg-white text-[#111827]" : "text-[#cbd5e1]",
              !on && !disabled && "hover:bg-white/[0.06] hover:text-white",
              disabled && "cursor-not-allowed",
              option.disabled && !on && "opacity-50"
            )}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => props.onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
