/**
 * Cursor tool: the clicks and shortcuts recorded beside the screen, shown as a
 * pulse on each click and a pill for each key combo, plus zooms that follow
 * the clicks. Click zooms are ordinary Zoom segments, so each can be kept,
 * edited or deleted.
 */
import { Check, MousePointer2 } from "lucide-react";
import { useEffect, useState } from "react";
import { clickZoomDepths, type ClickEffect, type ClickZoomDepth, type CursorSettings, type PointerRecording, type ZoomEffect } from "../../../shared/editor-domain";
import { formatSeconds } from "../utils";

const clickEffects: Array<{ id: ClickEffect; label: string }> = [
  { id: "ripple", label: "Ripple" },
  { id: "ring", label: "Ring" },
  { id: "off", label: "Off" }
];
const clickColors = ["#3b82f6", "#ff4b4b", "#facc15", "#22c55e", "#ffffff", "#a855f7"];

export type CursorPanelProps = {
  recording: PointerRecording | null;
  loading: boolean;
  settings: CursorSettings;
  clickCount: number;
  shortcutCount: number;
  clickZooms: ZoomEffect[];
  error: string | null;
  onChange: (patch: Partial<CursorSettings>) => void;
  onZoomOnClicks: (depth: ClickZoomDepth) => void;
  onRemoveZooms: (ids: string[]) => void;
  onSeek: (time: number) => void;
};

export function CursorPanel(props: CursorPanelProps) {
  const [depth, setDepth] = useState<ClickZoomDepth>(() => readDepth(props.clickZooms));
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  const zoomIds = props.clickZooms.map((zoom) => zoom.id).join(",");
  useEffect(() => setUnchecked(new Set()), [zoomIds]);

  if (props.loading) {
    return <p className="m-0 text-[12.5px] text-[#8a8a8a]">Reading the recorded pointer…</p>;
  }
  if (!props.recording) {
    return (
      <div className="grid content-start gap-3" data-cursor-panel data-cursor-empty>
        <span className="grid size-10 place-items-center rounded-xl bg-white/[0.06] text-neutral-300"><MousePointer2 size={18} /></span>
        <p className="m-0 text-[13px] font-bold text-white">No pointer data for this recording</p>
        <p className="m-0 text-[12.5px] leading-5 text-[#8a8a8a]">
          Recordings made from now on save the pointer beside the screen, so clicks can get a pulse and zooms can follow them.
        </p>
      </div>
    );
  }

  const hasClicks = props.recording.capturedClicks && props.clickCount > 0;
  const zoomOn = props.clickZooms.length > 0;
  const kept = props.clickZooms.filter((zoom) => !unchecked.has(zoom.id));

  return (
    <div className="grid min-h-0 content-start gap-[18px] overflow-auto" data-cursor-panel>
      {!props.recording.capturedClicks ? (
        <p className="m-0 rounded-xl bg-white/[0.04] px-3 py-2.5 text-[12px] leading-[18px] text-[#a3a3a3]" data-cursor-positions-only>
          Only the pointer's position was recorded. Clicks and shortcuts need the input helper, which this build doesn't include.
        </p>
      ) : null}

      <section className="grid gap-2">
        <SectionLabel>Cursor</SectionLabel>
        <p className="m-0 text-[12px] leading-[18px] text-[#8a8a8a]">
          The pointer is recorded as part of the screen, so it can't be resized, smoothed or hidden afterwards.
        </p>
      </section>

      <section className="grid gap-2.5" data-cursor-clicks>
        <div className="flex items-center justify-between gap-3">
          <SectionLabel>Clicks</SectionLabel>
          <span className="text-[11.5px] text-[#8a8a8a]">{countLabel(props.clickCount, "click")}</span>
        </div>
        <div className={`grid grid-cols-3 gap-1 rounded-lg bg-white/[0.05] p-1 ${hasClicks ? "" : "opacity-45"}`} role="radiogroup" aria-label="Click effect">
          {clickEffects.map((effect) => (
            <button
              className={`h-8 min-w-0 rounded-md text-xs font-extrabold transition disabled:cursor-not-allowed ${props.settings.clickEffect === effect.id ? "bg-white/[0.14] text-white" : "text-neutral-400 hover:text-white"}`}
              type="button"
              role="radio"
              aria-checked={props.settings.clickEffect === effect.id}
              data-click-effect={effect.id}
              disabled={!hasClicks}
              key={effect.id}
              onClick={() => props.onChange({ clickEffect: effect.id })}
            >
              {effect.label}
            </button>
          ))}
        </div>
        {props.settings.clickEffect !== "off" && hasClicks ? (
          <div className="flex items-center gap-2" role="radiogroup" aria-label="Click colour">
            {clickColors.map((color) => (
              <button
                className={`size-6 rounded-full ring-offset-2 ring-offset-[#0b0b0d] transition ${props.settings.clickColor === color ? "ring-2 ring-white" : "ring-1 ring-white/15 hover:ring-white/40"}`}
                style={{ background: color }}
                type="button"
                role="radio"
                aria-checked={props.settings.clickColor === color}
                aria-label={`Colour ${color}`}
                data-click-color={color}
                key={color}
                onClick={() => props.onChange({ clickColor: color })}
              />
            ))}
          </div>
        ) : null}
      </section>

      <section className="grid gap-2.5" data-cursor-keys>
        <SectionLabel>Keyboard</SectionLabel>
        <div className={`flex items-center justify-between gap-3 ${props.recording.capturedShortcuts ? "" : "opacity-45"}`}>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-white">Show shortcuts</div>
            <div className="mt-0.5 text-[11.5px] leading-4 text-[#8a8a8a]">
              {props.recording.capturedShortcuts
                ? `Key combos appear above the subtitles for 1.2 s · ${countLabel(props.shortcutCount, "combo")}`
                : "Shortcuts weren't recorded for this video."}
            </div>
          </div>
          <Switch
            label="Show shortcuts"
            on={props.settings.showShortcuts}
            disabled={!props.recording.capturedShortcuts}
            onChange={(showShortcuts) => props.onChange({ showShortcuts })}
          />
        </div>
      </section>

      <section className="grid gap-2.5" data-cursor-zoom>
        <SectionLabel>Auto-zoom</SectionLabel>
        <div className={`flex items-center justify-between gap-3 ${hasClicks ? "" : "opacity-45"}`}>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-white">Zoom in on clicks</div>
            <div className="mt-0.5 text-[11.5px] leading-4 text-[#8a8a8a]">Adds Zoom segments you can still edit. Zooms you placed stay.</div>
          </div>
          <Switch
            label="Zoom in on clicks"
            on={zoomOn}
            disabled={!hasClicks}
            onChange={(on) => (on ? props.onZoomOnClicks(depth) : props.onRemoveZooms(props.clickZooms.map((zoom) => zoom.id)))}
          />
        </div>
        <div className={`grid grid-cols-3 gap-1 rounded-lg bg-white/[0.05] p-1 ${hasClicks ? "" : "opacity-45"}`} role="radiogroup" aria-label="Zoom depth">
          {clickZoomDepths.map((value) => (
            <button
              className={`h-8 min-w-0 rounded-md text-xs font-extrabold transition disabled:cursor-not-allowed ${depth === value ? "bg-white/[0.14] text-white" : "text-neutral-400 hover:text-white"}`}
              type="button"
              role="radio"
              aria-checked={depth === value}
              data-zoom-depth={value}
              disabled={!hasClicks}
              key={value}
              onClick={() => {
                setDepth(value);
                if (zoomOn) props.onZoomOnClicks(value);
              }}
            >
              {value}x
            </button>
          ))}
        </div>
        {props.error ? <p className="m-0 text-[12px] leading-[18px] text-[#ff8a8a]" data-cursor-error>{props.error}</p> : null}
        {zoomOn ? (
          <div className="grid gap-2" data-click-zoom-review>
            <div className="rounded-xl bg-white/[0.035] px-3 py-1">
              {props.clickZooms.map((zoom, index) => {
                const on = !unchecked.has(zoom.id);
                return (
                  <div className={`flex items-center gap-2.5 py-2 ${index > 0 ? "border-t border-white/[0.06]" : ""}`} data-click-zoom={zoom.id} key={zoom.id}>
                    <button
                      className={`grid size-[18px] flex-none place-items-center rounded-[5px] border-[1.5px] ${on ? "border-white bg-white text-[#111827]" : "border-[#6b6b6b] bg-transparent"}`}
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      aria-label={`Keep the zoom at ${formatSeconds(zoom.start)}`}
                      onClick={() => setUnchecked((current) => {
                        const next = new Set(current);
                        if (next.has(zoom.id)) next.delete(zoom.id);
                        else next.add(zoom.id);
                        return next;
                      })}
                    >
                      {on ? <Check size={12} strokeWidth={3.2} /> : null}
                    </button>
                    <button
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      type="button"
                      onClick={() => props.onSeek(zoom.start)}
                    >
                      <span className="text-[12px] tabular-nums text-[#a3a3a3]">{formatSeconds(zoom.start)}</span>
                      <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-white">{`${(zoom.end - zoom.start).toFixed(1)} s`}</span>
                      <span className="text-[12px] text-[#a3a3a3]">{zoom.scale}x</span>
                    </button>
                  </div>
                );
              })}
            </div>
            {unchecked.size > 0 ? (
              <button
                className="inline-flex h-[32px] items-center justify-center rounded-lg bg-white px-3 text-[12.5px] font-extrabold text-black transition hover:bg-neutral-200"
                type="button"
                data-keep-click-zooms
                onClick={() => props.onRemoveZooms([...unchecked])}
              >
                {kept.length === 0 ? "Remove all click zooms" : `Keep ${countLabel(kept.length, "zoom")}`}
              </button>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function readDepth(zooms: readonly ZoomEffect[]): ClickZoomDepth {
  const scale = zooms[0]?.scale;
  return clickZoomDepths.find((value) => value === scale) ?? 2;
}

function countLabel(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function SectionLabel(props: { children: string }) {
  return <span className="truncate text-xs font-extrabold uppercase tracking-[0.05em] text-[#62748e]">{props.children}</span>;
}

function Switch(props: { on: boolean; label: string; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors disabled:cursor-not-allowed ${props.on ? "bg-[#ff4b4b]" : "bg-white/[0.16]"}`}
      type="button"
      role="switch"
      aria-checked={props.on}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={() => props.onChange(!props.on)}
    >
      <span className={`absolute top-0.5 size-[18px] rounded-full bg-white transition-[left] duration-150 ${props.on ? "left-[18px]" : "left-0.5"}`} />
    </button>
  );
}
