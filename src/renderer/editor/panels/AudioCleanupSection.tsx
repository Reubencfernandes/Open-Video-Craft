/** "Clean up audio" at the top of the Audio tool: voice, music and a before/after listen. */
import { LoaderCircle, Sparkles } from "lucide-react";
import { loudnessTargets } from "../../../shared/editor-domain";
import { RangeControl } from "../controls";
import type { LoudnessTarget, MusicDucking, VoiceCleanup } from "../types";

export type CleanupListen = {
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  playing: "before" | "after" | null;
  onPlay: (which: "before" | "after") => void;
};

const targetHints: Record<LoudnessTarget, string> = {
  [-14]: "YouTube and most sites play at about −14 LUFS",
  [-16]: "A common level for podcasts",
  [-23]: "The broadcast standard (EBU R128)"
};

export function AudioCleanupSection(props: {
  voice: VoiceCleanup;
  ducking: MusicDucking;
  hasMusic: boolean;
  listen: CleanupListen;
  onVoiceChange: (patch: Partial<VoiceCleanup>) => void;
  onDuckingChange: (patch: Partial<MusicDucking>) => void;
  onEnhance: () => void;
}) {
  const enhanced = props.voice.noise && props.voice.loudness;
  return (
    <div className="grid gap-4" data-audio-cleanup>
      <div className="grid gap-2.5 rounded-xl bg-white/[0.04] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-[#f5f5f5]">Enhance voice in one click</div>
          <div className="mt-0.5 text-[11.5px] leading-4 text-[#8a8a8a]">Turns on noise removal and −14 LUFS levelling with safe settings.</div>
        </div>
        {enhanced ? (
          <div className="flex flex-wrap gap-1.5" data-enhanced>
            <Chip>Noise removed</Chip>
            <Chip>{`Level ${formatLufs(props.voice.target)} LUFS`}</Chip>
          </div>
        ) : (
          <button
            className="inline-flex h-[34px] items-center justify-center gap-2 rounded-lg bg-white px-3 text-[12.5px] font-extrabold text-black transition-colors hover:bg-neutral-200"
            type="button"
            data-enhance-voice
            onClick={props.onEnhance}
          >
            <Sparkles size={14} /> Enhance voice
          </button>
        )}
      </div>

      <section className="grid gap-3">
        <SectionLabel>Voice · Mic</SectionLabel>
        <SwitchRow
          title="Remove background noise"
          detail="Fans, hum, keyboard"
          on={props.voice.noise}
          onChange={(noise) => props.onVoiceChange({ noise })}
        />
        {props.voice.noise ? (
          <RangeControl
            label="Amount"
            min={0}
            max={100}
            step={1}
            value={props.voice.noiseAmount}
            formatValue={(value) => (value < 34 ? "Gentle" : value < 67 ? "Medium" : "Strong")}
            onChange={(noiseAmount) => props.onVoiceChange({ noiseAmount })}
          />
        ) : null}
        <SwitchRow title="Reduce room echo" detail="Needs a speech model, coming later" on={false} disabled onChange={() => undefined} />
        <SwitchRow
          title="Even out loudness"
          detail="Quiet and loud parts end up the same level"
          on={props.voice.loudness}
          onChange={(loudness) => props.onVoiceChange({ loudness })}
        />
        {props.voice.loudness ? (
          <div className="grid gap-1.5">
            <div className="grid grid-cols-[auto_1fr] items-center gap-3">
              <span className="text-[12.5px] font-semibold text-[#a3a3a3]">Target</span>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-white/[0.05] p-1" role="radiogroup" aria-label="Loudness target">
                {loudnessTargets.map((target, index) => (
                  <button
                    className={`h-7 min-w-0 rounded-md text-xs font-extrabold transition ${props.voice.target === target ? "bg-white/[0.14] text-white" : "text-neutral-400 hover:text-white"}`}
                    type="button"
                    role="radio"
                    aria-checked={props.voice.target === target}
                    key={target}
                    onClick={() => props.onVoiceChange({ target })}
                  >
                    {index === 0 ? `${formatLufs(target)} LUFS` : formatLufs(target)}
                  </button>
                ))}
              </div>
            </div>
            <p className="m-0 text-[11.5px] leading-4 text-[#8a8a8a]">{targetHints[props.voice.target]}</p>
          </div>
        ) : null}
      </section>

      <section className="grid gap-3">
        <SectionLabel>Music</SectionLabel>
        <SwitchRow
          title="Lower music when you talk"
          detail={props.hasMusic ? "Drops under your voice, back up in the pauses" : "Add music to the timeline to use this"}
          on={props.ducking.enabled}
          onChange={(enabled) => props.onDuckingChange({ enabled })}
        />
        {props.ducking.enabled ? (
          <RangeControl
            label="Lower by"
            min={3}
            max={24}
            step={1}
            value={props.ducking.amount}
            suffix=" dB"
            onChange={(amount) => props.onDuckingChange({ amount })}
          />
        ) : null}
      </section>

      <section className="grid gap-2">
        <SectionLabel>Listen</SectionLabel>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-white/[0.05] p-1" aria-label="Listen to the clean up">
          {(["before", "after"] as const).map((which) => (
            <button
              className={`inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded-md text-xs font-extrabold transition ${props.listen.playing === which ? "bg-white/[0.14] text-white" : "text-neutral-400 hover:text-white"}`}
              type="button"
              aria-pressed={props.listen.playing === which}
              data-listen={which}
              key={which}
              disabled={props.listen.status === "loading"}
              onClick={() => props.listen.onPlay(which)}
            >
              {props.listen.status === "loading" && props.listen.playing === null ? <LoaderCircle className="animate-spin" size={13} /> : null}
              {which === "before" ? "Before" : "After"}
            </button>
          ))}
        </div>
        <p className="m-0 text-[11.5px] leading-4 text-[#8a8a8a]" data-listen-note>
          {props.listen.status === "loading"
            ? "Preparing 8 seconds from the playhead…"
            : props.listen.error ?? "Plays 8 seconds from the playhead. Export uses the same clean up."}
        </p>
      </section>
    </div>
  );
}

function formatLufs(value: number): string {
  return value < 0 ? `−${Math.abs(value)}` : String(value);
}

function Chip(props: { children: string }) {
  return <span className="inline-flex h-6 items-center rounded-full bg-white/[0.08] px-2.5 text-[11.5px] font-bold text-[#e5e5e5]">{props.children}</span>;
}

function SectionLabel(props: { children: string }) {
  return <span className="truncate text-xs font-extrabold uppercase tracking-[0.05em] text-[#62748e]">{props.children}</span>;
}

function SwitchRow(props: { title: string; detail: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className={`flex min-h-8 items-center justify-between gap-3 ${props.disabled ? "opacity-50" : ""}`}>
      <div className="min-w-0">
        <div className="text-[13px] font-semibold text-[#f5f5f5]">{props.title}</div>
        <div className="mt-0.5 text-[11.5px] leading-4 text-[#8a8a8a]">{props.detail}</div>
      </div>
      <button
        className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors disabled:cursor-not-allowed ${props.on ? "bg-[#ff4b4b]" : "bg-white/[0.16]"}`}
        type="button"
        role="switch"
        aria-checked={props.on}
        aria-label={props.title}
        disabled={props.disabled}
        onClick={() => props.onChange(!props.on)}
      >
        <span className={`absolute top-0.5 size-[18px] rounded-full bg-white transition-[left] duration-150 ${props.on ? "left-[18px]" : "left-0.5"}`} />
      </button>
    </div>
  );
}
