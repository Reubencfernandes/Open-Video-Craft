/**
 * Hide tool: boxes over private info (emails, keys, names) that blur,
 * pixelate or block it out, optionally following the page as it scrolls.
 */
import { EyeOff, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { RangeControl } from "../controls";
import type { Redaction, RedactionStyle } from "../types";

const styles: Array<{ id: RedactionStyle; label: string }> = [
  { id: "blur", label: "Blur" },
  { id: "pixelate", label: "Pixelate" },
  { id: "solid", label: "Solid" }
];

export function HidePanel(props: {
  redactions: Redaction[];
  selectedId: string | null;
  duration: number;
  currentTime: number;
  followingIds: ReadonlySet<string>;
  followError: string | null;
  onAdd: () => void;
  onSelect: (redaction: Redaction) => void;
  onUpdate: (id: string, patch: Partial<Redaction>) => void;
  onRemove: (id: string) => void;
}) {
  const selected = props.redactions.find((redaction) => redaction.id === props.selectedId) ?? null;

  return (
    <div className="grid min-h-0 content-start gap-[18px] overflow-auto" data-hide-panel>
      <button
        className="inline-flex h-[34px] items-center justify-center gap-1.5 rounded-lg bg-white px-3 text-[12.5px] font-extrabold text-black transition hover:bg-neutral-200"
        type="button"
        onClick={props.onAdd}
      >
        <Plus size={14} strokeWidth={2.4} /> Add area
      </button>

      <section className="grid gap-2.5">
        <SectionLabel>Areas</SectionLabel>
        {props.redactions.length === 0 ? (
          <p className="m-0 text-[12.5px] leading-5 text-[#8a8a8a]">
            Add an area and drag it over anything private, like an email, an API key or a name.
          </p>
        ) : (
          <div className="grid gap-1">
            {props.redactions.map((redaction) => {
              const on = redaction.enabled !== false;
              const name = redaction.label || "Hidden area";
              return (
                <div
                  className={`flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 ${redaction.id === props.selectedId ? "bg-white/[0.08]" : ""}`}
                  data-hide-row={redaction.id}
                  key={redaction.id}
                >
                  <button
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left text-white"
                    type="button"
                    onClick={() => props.onSelect(redaction)}
                  >
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-white/[0.08] text-neutral-300">
                      {props.followingIds.has(redaction.id) ? <LoaderCircle className="animate-spin" size={15} /> : <EyeOff size={15} />}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[12.5px] font-bold">{name}</span>
                      <span className="block text-[11px] text-[#8a8a8a]">{describeRange(redaction, props.duration)}</span>
                    </span>
                  </button>
                  <Switch label={`Show ${name}`} on={on} onChange={(enabled) => props.onUpdate(redaction.id, { enabled })} />
                </div>
              );
            })}
          </div>
        )}
      </section>

      {selected ? (
        <section className="grid gap-2.5" data-hide-selected>
          <SectionLabel>{`Selected · ${selected.label || "Hidden area"}`}</SectionLabel>
          <label className="flex h-10 min-w-0 items-center gap-3 rounded-xl bg-white/[0.055] px-3 ring-1 ring-inset ring-white/[0.045] focus-within:ring-white/25">
            <span className="w-11 shrink-0 text-xs font-bold text-neutral-400">Name</span>
            <input
              className="min-w-0 flex-1 bg-transparent text-[13px] font-semibold text-white outline-none placeholder:text-neutral-600"
              value={selected.label}
              maxLength={80}
              placeholder="Email · top bar"
              aria-label="Area name"
              onKeyDown={(event) => event.stopPropagation()}
              onChange={(event) => props.onUpdate(selected.id, { label: event.target.value })}
            />
          </label>
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-white/[0.05] p-1" role="radiogroup" aria-label="Hide style">
            {styles.map((style) => (
              <button
                className={`h-8 min-w-0 rounded-md text-xs font-extrabold transition ${selected.style === style.id ? "bg-white/[0.14] text-white" : "text-neutral-400 hover:text-white"}`}
                type="button"
                role="radio"
                aria-checked={selected.style === style.id}
                key={style.id}
                onClick={() => props.onUpdate(selected.id, { style: style.id })}
              >
                {style.label}
              </button>
            ))}
          </div>
          {selected.style === "solid" ? (
            <p className="m-0 text-[11.5px] leading-4 text-[#8a8a8a]">Solid is the safest for keys and passwords: blur can sometimes be reversed.</p>
          ) : (
            <RangeControl label="Strength" min={1} max={100} step={1} value={selected.strength} suffix="%" onChange={(strength) => props.onUpdate(selected.id, { strength })} />
          )}
          <div className="flex min-h-8 items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-[#f5f5f5]">Follow the area</div>
              <div className="mt-0.5 text-[11.5px] leading-4 text-[#8a8a8a]">
                {props.followingIds.has(selected.id)
                  ? "Following the page…"
                  : props.followError && selected.follow
                    ? props.followError
                    : "Stays on it when the page scrolls"}
              </div>
            </div>
            <Switch label="Follow the area" on={selected.follow} onChange={(follow) => props.onUpdate(selected.id, { follow })} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <TimeButton label="Starts" time={selected.start} onSet={() => props.onUpdate(selected.id, { start: Math.min(props.currentTime, selected.end - 0.1) })} />
            <TimeButton label="Ends" time={selected.end} onSet={() => props.onUpdate(selected.id, { end: Math.max(props.currentTime, selected.start + 0.1) })} />
          </div>
          <div className="flex gap-2">
            <button
              className="inline-flex h-[30px] flex-1 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition hover:bg-white/10"
              type="button"
              onClick={() => props.onUpdate(selected.id, { start: 0, end: props.duration })}
            >
              Whole video
            </button>
            <button
              className="inline-flex h-[30px] items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition hover:bg-white/10"
              type="button"
              aria-label="Remove area"
              onClick={() => props.onRemove(selected.id)}
            >
              <Trash2 size={13} /> Remove
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function TimeButton(props: { label: string; time: number; onSet: () => void }) {
  return (
    <button
      className="grid h-11 min-w-0 content-center rounded-xl bg-white/[0.055] px-3 text-left ring-1 ring-inset ring-white/[0.045] transition hover:bg-white/[0.08]"
      type="button"
      title={`Set to the playhead`}
      onClick={props.onSet}
    >
      <span className="text-[11px] font-bold text-neutral-400">{props.label} · set to playhead</span>
      <span className="text-[13px] font-extrabold tabular-nums text-white">{formatTime(props.time)}</span>
    </button>
  );
}

function describeRange(redaction: Redaction, duration: number): string {
  if (redaction.start <= 0.05 && redaction.end >= duration - 0.05) return "Whole video";
  return `${formatTime(redaction.start)} – ${formatTime(redaction.end)}`;
}

function formatTime(seconds: number): string {
  const whole = Math.max(0, seconds);
  const minutes = Math.floor(whole / 60);
  const rest = whole - minutes * 60;
  return `${String(minutes).padStart(2, "0")}:${rest.toFixed(1).padStart(4, "0")}`;
}

function SectionLabel(props: { children: string }) {
  return <span className="truncate text-xs font-extrabold uppercase tracking-[0.05em] text-[#62748e]">{props.children}</span>;
}

function Switch(props: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button
      className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors ${props.on ? "bg-[#ff4b4b]" : "bg-white/[0.16]"}`}
      type="button"
      role="switch"
      aria-checked={props.on}
      aria-label={props.label}
      onClick={() => props.onChange(!props.on)}
    >
      <span className={`absolute top-0.5 size-[18px] rounded-full bg-white transition-[left] duration-150 ${props.on ? "left-[18px]" : "left-0.5"}`} />
    </button>
  );
}
