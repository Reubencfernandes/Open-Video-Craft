/**
 * Clean up tool: cut long pauses and filler words in one pass. Every cut is
 * listed for review, and all of them land as a single undo step.
 */
import { Check, CircleCheck, Play, X } from "lucide-react";
import { useState } from "react";
import { fillerWordKeys, fillerWordLabels, pauseMinDurationRange, pausePaddingRange } from "../../../shared/editor-domain";
import { RangeControl } from "../controls";
import { formatClock } from "../export-settings";
import type { EditorCleanup } from "../useEditorCleanup";

export function CleanupPanel(props: {
  cleanup: EditorCleanup;
  /** Plays the video from just before a cut so it can be heard. */
  onPreview: (time: number) => void;
}) {
  const cleanup = props.cleanup;
  const [reviewing, setReviewing] = useState(false);
  const pauseNote = cleanup.pausesOn
    ? cleanup.pauseStatus === "unsaved"
      ? "Save the project to find pauses."
      : cleanup.pauseStatus === "loading"
        ? "Listening for pauses…"
        : cleanup.pauseStatus === "error"
          ? cleanup.pauseError ?? "Couldn’t read the sound."
          : null
    : null;

  return (
    <div className="grid min-h-0 content-start gap-[18px] overflow-auto" data-cleanup-panel>
      <section className="grid gap-2.5">
        <SectionLabel>Silences</SectionLabel>
        <SwitchRow label="Cut long pauses" on={cleanup.pausesOn} onChange={cleanup.setPausesOn} />
        <RangeControl
          label="Longer than"
          min={pauseMinDurationRange.min}
          max={pauseMinDurationRange.max}
          step={pauseMinDurationRange.step}
          value={cleanup.pauseOptions.minDuration}
          disabled={!cleanup.pausesOn}
          formatValue={(value) => `${value.toFixed(1)} s`}
          onChange={(minDuration) => cleanup.setPauseOptions({ minDuration })}
        />
        <RangeControl
          label="Keep around speech"
          min={pausePaddingRange.min}
          max={pausePaddingRange.max}
          step={pausePaddingRange.step}
          value={cleanup.pauseOptions.padding}
          disabled={!cleanup.pausesOn}
          formatValue={(value) => `${value.toFixed(2)} s`}
          onChange={(padding) => cleanup.setPauseOptions({ padding })}
        />
        {pauseNote ? <p className="text-xs leading-5 text-neutral-500" data-cleanup-pause-note>{pauseNote}</p> : null}
      </section>

      <section className="grid gap-2.5">
        <SectionLabel>Filler words</SectionLabel>
        <SwitchRow label="Cut filler words" on={cleanup.fillersOn} onChange={cleanup.setFillersOn} />
        {cleanup.hasWordTimings ? (
          <div className="flex flex-wrap gap-1.5" data-cleanup-words>
            {fillerWordKeys.map((word) => {
              const on = cleanup.fillerWords.includes(word);
              return (
                <button
                  className={`h-[30px] rounded-full px-2.5 text-xs font-bold transition-colors disabled:opacity-45 ${
                    on ? "bg-white text-[#111827]" : "bg-white/[0.06] text-[#a3a3a3] hover:bg-white/10 hover:text-white"
                  }`}
                  type="button"
                  role="switch"
                  aria-checked={on}
                  disabled={!cleanup.fillersOn}
                  key={word}
                  onClick={() => cleanup.toggleFillerWord(word)}
                >
                  {fillerWordLabels[word]} · {cleanup.fillerCounts[word]}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-xs leading-5 text-neutral-500">
            Filler words need subtitles with word timings. Generate subtitles first.
          </p>
        )}
      </section>

      <div className="rounded-xl bg-white/5 p-3.5 shadow-[inset_0_0_0_1px_rgb(255_255_255_/_0.06)]" data-cleanup-summary>
        <div className="text-xs text-[#a3a3a3]">Shorter by</div>
        <div className="mt-0.5 text-[26px] font-extrabold tabular-nums">{formatMinutes(cleanup.savedSeconds)}</div>
        <div className="mt-0.5 text-xs tabular-nums text-[#a3a3a3]">
          {formatMinutes(cleanup.duration)} → {formatMinutes(Math.max(0, cleanup.duration - cleanup.savedSeconds))} · {cleanup.cutCount} {cleanup.cutCount === 1 ? "cut" : "cuts"}
        </div>
      </div>

      <div className="flex gap-2">
        <button
          className="inline-flex h-[34px] flex-1 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition hover:bg-white/10 disabled:opacity-45"
          type="button"
          aria-expanded={reviewing}
          disabled={cleanup.candidates.length === 0}
          onClick={() => setReviewing((current) => !current)}
        >
          {reviewing ? "Hide review" : "Review"}
        </button>
        <button
          className="inline-flex h-[34px] flex-[1.4] items-center justify-center rounded-lg bg-white px-3 text-[12.5px] font-extrabold text-black transition hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-45"
          type="button"
          disabled={cleanup.cutCount === 0}
          onClick={cleanup.apply}
        >
          {cleanup.cutCount === 0 ? "Nothing to cut" : `Cut ${cleanup.cutCount}`}
        </button>
      </div>

      {cleanup.error ? <p className="text-xs leading-5 text-[#ff6b6b]" role="alert">{cleanup.error}</p> : null}

      {cleanup.result ? (
        <div
          className="flex items-center gap-3 rounded-xl bg-white/5 px-3.5 py-3 shadow-[inset_0_0_0_1px_rgb(255_255_255_/_0.06)]"
          role="status"
          data-cleanup-result
        >
          <CircleCheck className="shrink-0 text-[#22C55E]" size={18} />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-bold text-white">
              {cleanup.result.cuts} {cleanup.result.cuts === 1 ? "cut" : "cuts"} made
            </div>
            <div className="text-xs text-[#a3a3a3]">The video is {formatMinutes(cleanup.result.savedSeconds)} shorter</div>
          </div>
          <button
            className="h-7 rounded-md bg-white/[0.08] px-2.5 text-xs font-bold text-white hover:bg-white/[0.14]"
            type="button"
            onClick={cleanup.undo}
          >
            Undo
          </button>
          <button
            className="grid size-7 place-items-center rounded-md text-neutral-500 hover:bg-white/10 hover:text-white"
            type="button"
            aria-label="Dismiss"
            onClick={cleanup.dismissResult}
          >
            <X size={14} />
          </button>
        </div>
      ) : null}

      {reviewing && cleanup.candidates.length > 0 ? (
        <div className="grid rounded-xl bg-[#141416] px-3" data-cleanup-review>
          <p className="py-2 text-xs text-[#8a8a8a]">Listen to any cut and untick the ones to keep.</p>
          {cleanup.candidates.map((candidate) => {
            const cut = cleanup.isCut(candidate);
            const label = candidate.kind === "pause"
              ? candidate.label
              : `“${candidate.label}”${candidate.note && !cut ? `: ${candidate.note}` : ""}`;
            return (
              <div className="flex items-center gap-2.5 border-t border-white/[0.06] py-2" key={candidate.id}>
                <button
                  className={`grid size-[18px] shrink-0 place-items-center rounded-[5px] border-[1.5px] border-[#a3a3a3] text-[#111827] ${
                    cut ? "bg-white" : "bg-transparent"
                  }`}
                  type="button"
                  role="checkbox"
                  aria-checked={cut}
                  aria-label={`Cut ${label}`}
                  onClick={() => cleanup.setCut(candidate, !cut)}
                >
                  {cut ? <Check size={12} strokeWidth={3} /> : null}
                </button>
                <span className="text-xs tabular-nums text-[#a3a3a3]">{formatClock(candidate.start)}</span>
                <span className={`min-w-0 flex-1 truncate text-[12.5px] font-semibold ${cut ? "text-[#f5f5f5]" : "text-[#a3a3a3]"}`}>
                  {label}
                </span>
                <button
                  className="grid size-7 shrink-0 place-items-center rounded-md text-[#a3a3a3] hover:bg-white/10 hover:text-white"
                  type="button"
                  aria-label={`Play from ${formatClock(candidate.start)}`}
                  onClick={() => props.onPreview(Math.max(0, candidate.start - 1))}
                >
                  <Play size={13} />
                </button>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function SectionLabel(props: { children: string }) {
  return <span className="text-xs font-extrabold uppercase tracking-[0.05em] text-[#62748e]">{props.children}</span>;
}

function SwitchRow(props: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-3">
      <span className="text-[13px] font-semibold text-[#f5f5f5]">{props.label}</span>
      <button
        className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors ${props.on ? "bg-[#ff4b4b]" : "bg-white/[0.16]"}`}
        type="button"
        role="switch"
        aria-checked={props.on}
        aria-label={props.label}
        onClick={() => props.onChange(!props.on)}
      >
        <span
          className={`absolute top-0.5 size-[18px] rounded-full bg-white transition-[left] duration-150 ${props.on ? "left-[18px]" : "left-0.5"}`}
        />
      </button>
    </div>
  );
}

/** "0:18", "2:48". */
function formatMinutes(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
