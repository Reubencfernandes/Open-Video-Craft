/**
 * The shapes half of the Text & shapes tool: add an arrow, box, highlight,
 * numbered step, callout or spotlight, then style the selected one.
 */
import { Circle, Focus, Highlighter, MessageSquare, MoveUpRight, Square, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { shapeColorChoices, shapeDefaults } from "../../../shared/editor-domain";
import { RangeControl } from "../controls";
import type { ShapeAnimation, ShapeKind, ShapeOverlay } from "../types";

const kinds: Array<{ kind: ShapeKind; icon: ReactNode }> = [
  { kind: "arrow", icon: <MoveUpRight size={18} /> },
  { kind: "box", icon: <Square size={18} /> },
  { kind: "highlight", icon: <Highlighter size={18} /> },
  { kind: "step", icon: <Circle size={18} /> },
  { kind: "callout", icon: <MessageSquare size={18} /> },
  { kind: "spotlight", icon: <Focus size={18} /> }
];

const animations: Array<{ value: ShapeAnimation; label: string }> = [
  { value: "none", label: "None" },
  { value: "draw", label: "Draw on" },
  { value: "pop", label: "Pop" }
];

export function ShapesSection(props: {
  selected: ShapeOverlay | null;
  stepNumber: number | null;
  currentTime: number;
  onAdd: (kind: ShapeKind) => void;
  onUpdate: (id: string, patch: Partial<ShapeOverlay>) => void;
  onRemove: (id: string) => void;
}) {
  const selected = props.selected;
  const name = selected ? `${shapeDefaults[selected.kind].label}${selected.kind === "step" && props.stepNumber ? ` ${props.stepNumber}` : ""}` : "";
  return (
    <div className="grid gap-[18px]" data-shapes-section>
      <section className="grid gap-2.5">
        <SectionLabel>Add</SectionLabel>
        <div className="grid grid-cols-3 gap-1.5">
          {kinds.map((item) => (
            <button
              className={`flex h-14 flex-col items-center justify-center gap-1 rounded-[10px] text-[11px] font-bold transition ${
                selected?.kind === item.kind ? "bg-white/[0.12] text-white" : "bg-white/[0.05] text-neutral-300 hover:bg-white/[0.09] hover:text-white"
              }`}
              type="button"
              key={item.kind}
              data-add-shape={item.kind}
              onClick={() => props.onAdd(item.kind)}
            >
              {item.icon}
              {shapeDefaults[item.kind].label}
            </button>
          ))}
        </div>
      </section>

      {selected ? (
        <section className="grid gap-3" data-selected-shape={selected.kind}>
          <SectionLabel>{`Selected · ${name}`}</SectionLabel>
          {selected.kind === "callout" ? (
            <label className="flex h-10 min-w-0 items-center gap-3 rounded-xl bg-white/[0.055] px-3 ring-1 ring-inset ring-white/[0.045] focus-within:ring-white/25">
              <span className="w-10 shrink-0 text-xs font-bold text-neutral-400">Text</span>
              <input
                className="min-w-0 flex-1 bg-transparent text-[13px] font-semibold text-white outline-none placeholder:text-neutral-600"
                value={selected.text ?? ""}
                maxLength={120}
                placeholder="Under 1% is healthy"
                aria-label="Callout text"
                onKeyDown={(event) => event.stopPropagation()}
                onChange={(event) => props.onUpdate(selected.id, { text: event.target.value })}
              />
            </label>
          ) : null}
          {selected.kind !== "spotlight" ? (
            <div className="grid gap-2">
              <span className="text-xs font-extrabold text-slate-400">Colour</span>
              <div className="flex gap-2.5 p-0.5">
                {shapeColorChoices.map((choice) => (
                  <button
                    className="size-6 rounded-full border border-white/20"
                    style={{
                      background: choice.value,
                      outline: selected.color.toLowerCase() === choice.value ? "2px solid #ffffff" : "none",
                      outlineOffset: 2
                    }}
                    type="button"
                    aria-label={choice.label}
                    aria-pressed={selected.color.toLowerCase() === choice.value}
                    key={choice.value}
                    onClick={() => props.onUpdate(selected.id, { color: choice.value })}
                  />
                ))}
              </div>
            </div>
          ) : null}
          {selected.kind === "arrow" || selected.kind === "box" ? (
            <RangeControl
              label="Line width"
              min={2}
              max={16}
              step={1}
              value={selected.lineWidth}
              suffix=" px"
              formatValue={(value) => `${Math.round(value)} px`}
              onChange={(lineWidth) => props.onUpdate(selected.id, { lineWidth })}
            />
          ) : null}
          <div className="grid gap-2">
            <span className="text-xs font-extrabold text-slate-400">Animate in</span>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-white/[0.05] p-1" role="radiogroup" aria-label="Animate in">
              {animations.map((animation) => (
                <button
                  className={`h-8 min-w-0 truncate rounded-md px-1.5 text-xs font-extrabold transition ${
                    selected.animation === animation.value ? "bg-white/[0.14] text-white" : "text-neutral-400 hover:text-white"
                  }`}
                  type="button"
                  role="radio"
                  aria-checked={selected.animation === animation.value}
                  key={animation.value}
                  onClick={() => props.onUpdate(selected.id, { animation: animation.value })}
                >
                  {animation.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <TimeButton label="Starts" time={selected.start} onSet={() => props.onUpdate(selected.id, { start: Math.min(props.currentTime, selected.end - 0.1) })} />
            <TimeButton label="Ends" time={selected.end} onSet={() => props.onUpdate(selected.id, { end: Math.max(props.currentTime, selected.start + 0.1) })} />
          </div>
          <button
            className="inline-flex h-[30px] items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition hover:bg-white/10"
            type="button"
            onClick={() => props.onRemove(selected.id)}
          >
            <Trash2 size={13} /> Remove {shapeDefaults[selected.kind].label.toLowerCase()}
          </button>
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
      title="Set to the playhead"
      onClick={props.onSet}
    >
      <span className="text-[11px] font-bold text-neutral-400">{props.label} · set to playhead</span>
      <span className="text-[13px] font-extrabold tabular-nums text-white">{formatTime(props.time)}</span>
    </button>
  );
}

function formatTime(seconds: number): string {
  const whole = Math.max(0, seconds);
  const minutes = Math.floor(whole / 60);
  return `${String(minutes).padStart(2, "0")}:${(whole - minutes * 60).toFixed(1).padStart(4, "0")}`;
}

function SectionLabel(props: { children: string }) {
  return <span className="truncate text-xs font-extrabold uppercase tracking-[0.05em] text-[#62748e]">{props.children}</span>;
}
