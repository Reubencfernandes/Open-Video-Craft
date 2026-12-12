/**
 * Subtitles tool: speech-to-text (on-device Whisper or a cloud provider),
 * style selection, per-subtitle text editing, and read-only timing details.
 */
import { SubtitleLanguagesSection } from "./SubtitleLanguagesSection";
import type { SubtitleLanguagesProps } from "./SubtitleLanguagesSection";
import { TranscriptView } from "./TranscriptView";
import type { TranscriptViewProps } from "./TranscriptView";
import { Captions, ChevronDown, WandSparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ProviderKeysView, SttProviderId } from "../../../shared/types";
import { BubbleActionButton } from "../../BubbleActionButton";
import { ApiKeyPromptPill } from "./ApiKeyPromptPill";
import { FloatingSelect } from "../FloatingSelect";
import {
  formatSubtitleTimecode,
  getSubtitleTimelineProgressPosition,
  isSubtitleActiveAtTime
} from "../subtitle-time";
import type { SubtitleSegment, SubtitleStyle } from "../types";
import type { SttStatus } from "../useSubtitleGeneration";

export type { SttStatus } from "../useSubtitleGeneration";

const subtitleStyleOptions: Array<{ id: SubtitleStyle; label: string }> = [
  { id: "clean", label: "Clean" },
  { id: "karaoke", label: "Karaoke" },
  { id: "boxed", label: "Boxed" },
  { id: "pop", label: "Pop" }
];

const sttProviderOptions: Array<{ id: SttProviderId; label: string }> = [
  { id: "whisper-local", label: "Whisper base multilingual (on-device)" },
  { id: "cohere", label: "Cohere Transcribe (cloud)" },
  { id: "gemini", label: "Gemini (cloud)" }
];

/** Languages supported by Cohere Transcribe. */
const cohereLanguageOptions: Array<{ code: string; label: string }> = [
  { code: "en", label: "English" }, { code: "de", label: "German" },
  { code: "fr", label: "French" }, { code: "it", label: "Italian" },
  { code: "es", label: "Spanish" }, { code: "pt", label: "Portuguese" },
  { code: "el", label: "Greek" }, { code: "nl", label: "Dutch" },
  { code: "pl", label: "Polish" }, { code: "vi", label: "Vietnamese" },
  { code: "zh", label: "Chinese" }, { code: "ar", label: "Arabic" },
  { code: "ja", label: "Japanese" }, { code: "ko", label: "Korean" }
];

/**
 * "Subs" tool: add subtitles manually or auto-generate them with on-device
 * speech-to-text, pick the rendering style, and edit the selected subtitle's
 * text. Timing is adjusted directly from the subtitle lane in the timeline.
 */
export function SubtitlesPanel(props: {
  sttStatus: SttStatus;
  sttDownloadProgress: number | null;
  sttModelLabel: string;
  sttProvider: SttProviderId;
  providerKeys: ProviderKeysView | null;
  subtitleLanguage: string;
  subtitleStyle: SubtitleStyle;
  subtitles: SubtitleSegment[];
  selectedSubtitleId: string | null;
  selectedSubtitle: SubtitleSegment | null;
  duration: number;
  currentTime: number;
  onAddSubtitle: () => void;
  onGenerateSubtitles: () => void;
  onCancelTranscription: () => void;
  onSttProviderChange: (provider: SttProviderId) => void;
  onCohereLanguageChange: (language: string) => void;
  onOpenAiSettings: () => void;
  onStyleChange: (style: SubtitleStyle) => void;
  onUpdateSubtitle: (id: string, updates: Partial<SubtitleSegment>) => void;
  onSelectSubtitle: (subtitleId: string | null) => void;
  languages?: SubtitleLanguagesProps;
  transcript?: TranscriptViewProps;
}) {
  const [view, setView] = useState<"subtitles" | "transcript">("subtitles");
  const orderedSubtitles = [...props.subtitles].sort(
    (left, right) =>
      left.start - right.start ||
      left.end - right.end ||
      left.id.localeCompare(right.id)
  );
  const subtitleIdsKey = orderedSubtitles.map((subtitle) => subtitle.id).join("\u0000");
  const progressPosition = getSubtitleTimelineProgressPosition(
    orderedSubtitles,
    props.currentTime
  );
  const [expandedSubtitleId, setExpandedSubtitleId] = useState<string | null>(
    () => props.selectedSubtitleId ?? orderedSubtitles[0]?.id ?? null
  );
  const busy = props.sttStatus === "loading" || props.sttStatus === "transcribing";
  const isCloudProvider = props.sttProvider !== "whisper-local";
  const missingKey =
    (props.sttProvider === "cohere" && props.providerKeys?.hasCohereKey === false) ||
    (props.sttProvider === "gemini" && props.providerKeys?.hasGeminiKey === false);
  const providerLabel =
    sttProviderOptions.find((option) => option.id === props.sttProvider)?.label ??
    props.sttModelLabel;

  useEffect(() => {
    if (props.selectedSubtitleId) {
      setExpandedSubtitleId(props.selectedSubtitleId);
    }
  }, [props.selectedSubtitleId]);

  useEffect(() => {
    const subtitleIds = subtitleIdsKey ? subtitleIdsKey.split("\u0000") : [];
    setExpandedSubtitleId((current) => {
      if (current && subtitleIds.includes(current)) return current;
      return subtitleIds[0] ?? null;
    });
  }, [subtitleIdsKey]);

  const viewToggle = props.transcript ? (
    <div className="grid grid-cols-2 gap-0.5 rounded-[10px] bg-white/[0.06] p-[3px]" role="tablist" aria-label="Subtitles view">
      {(["subtitles", "transcript"] as const).map((option) => (
        <button
          key={option}
          className={`h-8 min-w-0 truncate rounded-lg text-xs font-bold transition ${view === option ? "bg-white text-[#111827]" : "text-neutral-400 hover:text-white"}`}
          type="button"
          role="tab"
          aria-selected={view === option}
          data-subtitles-view={option}
          onClick={() => setView(option)}
        >
          {option === "subtitles" ? "Subtitles" : "Transcript"}
        </button>
      ))}
    </div>
  ) : null;

  if (props.transcript && view === "transcript") {
    return (
      <div className="grid min-h-0 content-start gap-3 overflow-auto">
        {viewToggle}
        {props.transcript.sentences.length > 0 ? (
          <TranscriptView {...props.transcript} />
        ) : (
          <div className="grid gap-2 rounded-lg border border-dashed border-white/10 p-4 text-center">
            <span className="text-sm font-bold text-slate-300">No transcript yet</span>
            <span className="text-[11.5px] leading-4 text-[#8a8a8a]">Auto-generate subtitles first; the transcript comes from their word timings.</span>
            <button className="mx-auto text-[12px] font-semibold text-white underline decoration-white/30 underline-offset-2" type="button" onClick={() => setView("subtitles")}>
              Go to subtitles
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="grid min-h-0 content-start gap-3 overflow-auto">
      {viewToggle}
      <BubbleActionButton
        className="min-h-11 w-full rounded-xl px-3 text-sm font-extrabold"
        onClick={props.onAddSubtitle}
      >
        <Captions className="shrink-0" size={16} />
        <span className="truncate">Add subtitle</span>
      </BubbleActionButton>
      <p className="text-[0.69rem] leading-4 text-neutral-400">
        {isCloudProvider
          ? "Cloud transcription sends the project audio to the selected provider using your API key."
          : "First use downloads the on-device speech model and requires an internet connection. Transcription then runs in a background worker."}{" "}
        All camera, screen, and mic audio is transcribed together.
      </p>
      <button
        className="inline-flex min-h-10 min-w-0 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.055] px-3 text-sm font-bold text-white hover:bg-white/10 disabled:cursor-wait disabled:opacity-60"
        type="button"
        disabled={busy || missingKey}
        data-auto-generate-subtitles
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          props.onGenerateSubtitles();
        }}
      >
        <WandSparkles className="shrink-0" size={16} />
        <span className="min-w-0 truncate">
          {props.sttStatus === "loading"
            ? `${isCloudProvider ? "Preparing audio" : `Loading ${props.sttModelLabel}`}${props.sttDownloadProgress === null ? "" : ` ${Math.round(props.sttDownloadProgress)}%`}…`
            : props.sttStatus === "transcribing"
              ? "Transcribing…"
              : "Auto-generate subtitles"}
        </span>
      </button>
      {busy && isCloudProvider ? (
        <button
          className="inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-white/10 px-3 text-xs font-bold text-slate-300 hover:bg-white/10"
          type="button"
          onClick={props.onCancelTranscription}
        >
          <X size={13} /> Cancel transcription
        </button>
      ) : null}
      <div className="grid gap-2.5 text-xs" data-subtitle-model-settings>
        <div className="grid gap-2">
          <span className="font-bold text-slate-400">Model</span>
          <FloatingSelect
            ariaLabel="Model"
            value={props.sttProvider}
            disabled={busy}
            options={sttProviderOptions.map((option) => ({
              value: option.id,
              label: option.label
            }))}
            onChange={props.onSttProviderChange}
          />
        </div>
        {props.sttProvider === "cohere" ? (
          <div className="grid gap-2">
            <span className="font-bold text-slate-400">Spoken language</span>
            <FloatingSelect
              ariaLabel="Spoken language"
              value={props.providerKeys?.cohereLanguage ?? "en"}
              disabled={busy}
              options={cohereLanguageOptions.map((option) => ({
                value: option.code,
                label: option.label
              }))}
              onChange={props.onCohereLanguageChange}
            />
          </div>
        ) : null}
        {missingKey ? (
          <ApiKeyPromptPill
            onClick={props.onOpenAiSettings}
            provider={props.sttProvider === "cohere" ? "cohere" : "gemini"}
          >
            Add your {providerLabel.split(" ")[0]} API key to use this model
          </ApiKeyPromptPill>
        ) : null}
        {props.sttProvider === "whisper-local" ? (
          <>
            <div className="flex min-w-0 items-baseline justify-between gap-3">
              <span className="flex-none font-bold text-slate-400">Spoken language</span>
              <span className="min-w-0 truncate text-right font-semibold text-white">
                Auto-detect (any language)
              </span>
            </div>
            {props.subtitleLanguage !== "Auto-detected" ? (
              <div className="flex min-w-0 items-baseline justify-between gap-3">
                <span className="flex-none font-bold text-slate-400">Detected</span>
                <span className="min-w-0 truncate text-right font-semibold text-white">
                  {props.subtitleLanguage}
                </span>
              </div>
            ) : null}
          </>
        ) : (
          <div className="flex min-w-0 items-baseline justify-between gap-3">
            <span className="flex-none font-bold text-slate-400">Language</span>
            <span className="min-w-0 truncate text-right font-semibold text-white">{props.subtitleLanguage}</span>
          </div>
        )}
      </div>
      <div className="grid gap-2">
        <span className="text-xs font-bold text-slate-400">Subtitle style</span>
        <div
          className="grid grid-cols-4 gap-0.5 rounded-[10px] bg-white/[0.06] p-[3px]"
          role="radiogroup"
          aria-label="Subtitle style"
        >
          {subtitleStyleOptions.map((option) => (
            <button
              className={`editor-choice-button h-8 min-w-0 truncate whitespace-nowrap rounded-lg px-1 text-center text-xs font-bold ${
                props.subtitleStyle === option.id
                  ? "bg-white text-[#111827]"
                  : "bg-transparent text-neutral-400 hover:text-white"
              }`}
              type="button"
              role="radio"
              key={option.id}
              aria-checked={props.subtitleStyle === option.id}
              aria-pressed={props.subtitleStyle === option.id}
              onClick={() => props.onStyleChange(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      {props.languages && props.subtitles.length > 0 ? <SubtitleLanguagesSection {...props.languages} /> : null}
      {props.subtitles.length === 0 ? (
        <div className="rounded-lg border border-dashed border-white/10 p-4 text-center text-sm font-bold text-slate-400">
          No subtitles
        </div>
      ) : (
        <div className="relative grid gap-1.5" data-subtitle-timeline>
          {orderedSubtitles.map((subtitle, index) => {
            const isActive = isSubtitleActiveAtTime(subtitle, props.currentTime);
            const isSelected = expandedSubtitleId === subtitle.id;
            const nextSubtitle = orderedSubtitles[index + 1] ?? null;

            return (
              <SubtitleTimelineItem
                key={subtitle.id}
                subtitle={subtitle}
                currentTime={props.currentTime}
                nextSubtitleId={nextSubtitle?.id ?? null}
                connectorProgress={nextSubtitle
                  ? props.currentTime >= nextSubtitle.start
                    ? 1
                    : progressPosition?.fromId === subtitle.id
                      ? progressPosition.progress
                      : 0
                  : null}
                active={isActive}
                passed={props.currentTime >= subtitle.start}
                selected={isSelected}
                onSelect={() => {
                  const nextId = isSelected ? null : subtitle.id;
                  setExpandedSubtitleId(nextId);
                  props.onSelectSubtitle(nextId);
                }}
                onUpdate={(updates) => props.onUpdateSubtitle(subtitle.id, updates)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

function SubtitleTimelineItem(props: {
  subtitle: SubtitleSegment;
  currentTime: number;
  nextSubtitleId: string | null;
  connectorProgress: number | null;
  active: boolean;
  passed: boolean;
  selected: boolean;
  onSelect: () => void;
  onUpdate: (updates: Partial<SubtitleSegment>) => void;
}) {
  const editorId = `subtitle-editor-${props.subtitle.id}`;
  const surfaceClassName = props.active
    ? "subtitle-timeline-card-active text-white"
    : props.selected
      ? "bg-white/[0.06] text-white"
      : "bg-transparent text-neutral-400 hover:bg-white/[0.045] hover:text-neutral-200";
  const cueProgress = props.active
    ? Math.max(0, Math.min(1, (props.currentTime - props.subtitle.start) / Math.max(0.001, props.subtitle.end - props.subtitle.start)))
    : 0;

  return (
    <div className="relative min-w-0 pl-6">
      {props.nextSubtitleId ? (
        <span
          aria-hidden="true"
          className="subtitle-timeline-connector pointer-events-none absolute left-[0.34rem] top-[1.56rem] z-0 h-[calc(100%-0.25rem)] w-1"
          data-subtitle-connector={`${props.subtitle.id}:${props.nextSubtitleId}`}
        >
          {props.connectorProgress !== null && props.connectorProgress > 0 ? (
            <span
              className="subtitle-timeline-progress"
              data-subtitle-progress
              style={{ height: `${props.connectorProgress * 100}%` }}
            />
          ) : null}
        </span>
      ) : null}
      <span
        aria-hidden="true"
        className={`subtitle-timeline-marker absolute z-[1] rounded-full transition-[background-color,width,height] duration-200 ${
          props.active
            ? "left-[0.031rem] top-[0.56rem] size-3.5 bg-[#ff4b4b]"
            : props.passed
              ? "left-[0.156rem] top-[0.69rem] size-2.5 bg-[#ff4b4b]"
              : "left-[0.156rem] top-[0.69rem] size-2.5 bg-neutral-600"
        }`}
        data-subtitle-marker-state={props.active ? "active" : props.passed ? "passed" : "future"}
      />
      <div
        className={`subtitle-timeline-card relative overflow-hidden rounded-xl transition-[background-color,color] duration-300 ${surfaceClassName}`}
        data-active-subtitle-section={props.active ? "true" : undefined}
      >
        <button
          className={`group grid w-full min-w-0 gap-1 bg-transparent px-3 pt-2.5 text-left ${props.active ? "pb-3.5" : "pb-2.5"}`}
          type="button"
          aria-controls={editorId}
          aria-current={props.active ? "true" : undefined}
          aria-expanded={props.selected}
          aria-pressed={props.selected}
          data-active-subtitle={props.active ? "true" : undefined}
          onClick={props.onSelect}
        >
          <span className="flex min-w-0 items-center justify-between gap-2">
            <span
              className={`min-w-0 truncate text-[0.62rem] font-bold tracking-[0.08em] tabular-nums transition-colors ${
                props.active ? "text-[#ff6b6b]" : "text-neutral-500 group-hover:text-neutral-400"
              }`}
            >
              {formatSubtitleTimecode(props.subtitle.start)} – {formatSubtitleTimecode(props.subtitle.end)}
            </span>
            <span className="inline-flex shrink-0 items-center gap-2">
              {props.active ? (
                <span className="inline-flex items-center gap-[5px] text-[0.59rem] font-extrabold uppercase tracking-[0.1em] text-[#ff6b6b]">
                  <span aria-hidden="true" className="inline-flex h-[9px] items-end gap-[1.5px]">
                    <span className="h-[5px] w-0.5 rounded-[1px] bg-current" />
                    <span className="h-[9px] w-0.5 rounded-[1px] bg-current" />
                    <span className="h-1.5 w-0.5 rounded-[1px] bg-current" />
                  </span>
                  Playing now
                </span>
              ) : null}
              <ChevronDown
                className={`shrink-0 transition-transform duration-300 ${props.selected ? "rotate-180 text-white" : "text-neutral-500"}`}
                size={14}
              />
            </span>
          </span>
          <span className="whitespace-normal break-words text-[0.82rem] font-semibold leading-5">
            {props.subtitle.text}
          </span>
        </button>
        {props.active ? (
          <span aria-hidden="true" className="absolute inset-x-3 bottom-1.5 h-0.5 overflow-hidden rounded-sm bg-white/[0.08]" data-subtitle-cue-progress>
            <span className="block h-full bg-[#ff4b4b]" style={{ width: `${cueProgress * 100}%` }} />
          </span>
        ) : null}

        <div
          className={`grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)] ${
            props.selected
              ? "grid-rows-[1fr] opacity-100"
              : "pointer-events-none grid-rows-[0fr] opacity-0"
          }`}
          aria-hidden={!props.selected}
        >
          <div className="min-h-0 overflow-hidden">
            <div
              className="grid gap-2.5 border-t border-white/[0.07] px-3 pb-3 pt-2.5"
              id={editorId}
              data-subtitle-editor={props.selected ? "true" : undefined}
            >
              <label className="grid gap-1.5 text-[0.62rem] font-bold uppercase tracking-[0.08em] text-neutral-500">
                <span>Subtitle text</span>
                <textarea
                  className="min-h-20 resize-y rounded-lg border border-white/[0.09] bg-black/25 p-2.5 text-xs font-semibold normal-case leading-5 tracking-normal text-white outline-none transition-[border-color,background-color,box-shadow] placeholder:text-neutral-600 focus:border-white/25 focus:bg-black/35 disabled:opacity-50"
                  value={props.subtitle.text}
                  disabled={!props.selected}
                  onChange={(event) => props.onUpdate({ text: event.target.value })}
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <SubtitleTimeDisplay label="Start" seconds={props.subtitle.start} />
                <SubtitleTimeDisplay label="End" seconds={props.subtitle.end} />
              </div>
              <span className="text-center text-[0.56rem] font-semibold text-neutral-600">
                Adjust timing by dragging the subtitle clip in the timeline
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function SubtitleTimeDisplay(props: {
  label: "Start" | "End";
  seconds: number;
}) {
  return (
    <div className="grid min-w-0 gap-1.5 text-[0.62rem] font-bold uppercase tracking-[0.08em] text-neutral-500">
      <span>{props.label}</span>
      <output
        className="grid h-9 min-w-0 place-items-center rounded-lg border border-white/[0.09] bg-black/20 px-2 text-center text-xs font-bold tabular-nums tracking-normal text-neutral-300"
        aria-label={`Subtitle ${props.label.toLowerCase()} time`}
        aria-readonly="true"
      >
        {formatSubtitleTimecode(props.seconds)}
      </output>
    </div>
  );
}
