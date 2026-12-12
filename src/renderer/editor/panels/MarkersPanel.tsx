/**
 * Markers tool: flags on the timeline, the ones that are chapters, a YouTube
 * chapter list checked against YouTube's rules, and whether exports carry them.
 */
import { Check, CircleAlert, CircleCheck, Copy, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { checkYouTubeChapters, formatChapterList, formatChapterTime, getChapters } from "../../../shared/editor-domain";
import type { TimelineMarker } from "../types";

export function MarkersPanel(props: {
  markers: TimelineMarker[];
  duration: number;
  selectedMarkerId: string | null;
  embedChapters: boolean;
  onAddMarker: () => void;
  onUpdateMarker: (id: string, patch: Partial<TimelineMarker>) => void;
  onRemoveMarker: (id: string) => void;
  onSelectMarker: (marker: TimelineMarker) => void;
  onEmbedChaptersChange: (embed: boolean) => void;
}) {
  const chapters = getChapters(props.markers, props.duration);
  const check = checkYouTubeChapters(chapters);
  const list = formatChapterList(chapters);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <div className="grid min-h-0 content-start gap-[18px] overflow-auto" data-markers-panel>
      <section className="grid gap-2">
        <div className="flex items-center justify-between gap-3">
          <SectionLabel>Markers</SectionLabel>
          {props.markers.length > 0 ? <span className="text-[11px] font-bold text-[#8a8a8a]">Chapter</span> : null}
        </div>
        {props.markers.length === 0 ? (
          <p className="rounded-xl bg-white/[0.03] px-3 py-4 text-center text-xs leading-5 text-neutral-500">
            Add a marker at the playhead to name a moment. Turn markers into chapters for YouTube and video players.
          </p>
        ) : (
          <div>
            {props.markers.map((marker, index) => (
              <div
                className={`group flex items-center gap-2 rounded-lg px-1 py-[5px] ${index > 0 ? "border-t border-white/[0.06]" : ""} ${
                  props.selectedMarkerId === marker.id ? "bg-white/[0.05]" : ""
                }`}
                key={marker.id}
                data-marker-row
              >
                <button
                  className="w-[38px] flex-none text-left text-[11.5px] font-bold tabular-nums text-[#a3a3a3] hover:text-white"
                  type="button"
                  title="Go to this marker"
                  onClick={() => props.onSelectMarker(marker)}
                >
                  {formatChapterTime(marker.time)}
                </button>
                <input
                  className="h-7 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 text-[12.5px] font-semibold text-white outline-none placeholder:text-neutral-600 hover:border-white/[0.08] focus:border-white/25 focus:bg-white/[0.04]"
                  value={marker.title}
                  maxLength={100}
                  placeholder="Untitled"
                  aria-label={`Title for the marker at ${formatChapterTime(marker.time)}`}
                  onFocus={() => props.onSelectMarker(marker)}
                  onChange={(event) => props.onUpdateMarker(marker.id, { title: event.target.value })}
                  onKeyDown={(event) => {
                    // Typing a title must not trigger editor shortcuts such as M or Delete.
                    event.stopPropagation();
                    if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
                  }}
                />
                <Switch
                  on={marker.chapter}
                  label={`Chapter: ${marker.title || formatChapterTime(marker.time)}`}
                  onChange={(chapter) => props.onUpdateMarker(marker.id, { chapter })}
                />
                <button
                  className="grid size-6 flex-none place-items-center rounded-md text-neutral-600 opacity-0 transition hover:bg-white/10 hover:text-white focus-visible:opacity-100 group-hover:opacity-100"
                  type="button"
                  aria-label={`Delete the marker at ${formatChapterTime(marker.time)}`}
                  onClick={() => props.onRemoveMarker(marker.id)}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex items-center justify-between">
          <button
            className="inline-flex h-[34px] items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition hover:bg-white/10"
            type="button"
            onClick={props.onAddMarker}
          >
            <Plus size={14} />
            Add marker
          </button>
          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[#8a8a8a]">
            or press
            <kbd className="rounded-[5px] bg-white/10 px-1.5 py-px font-sans text-[11px] font-bold text-[#e5e5e5]">M</kbd>
          </span>
        </div>
      </section>

      <section className="grid gap-2.5">
        <SectionLabel>YouTube description</SectionLabel>
        <div className="flex items-start gap-2.5 text-xs leading-[18px] text-[#d4d4d4]" data-chapter-check>
          {check.ok
            ? <CircleCheck className="mt-px shrink-0 text-[#22C55E]" size={16} />
            : <CircleAlert className="mt-px shrink-0 text-[#F59E0B]" size={16} />}
          <span>{check.message}</span>
        </div>
        {chapters.length > 0 ? (
          <pre className="m-0 whitespace-pre-wrap rounded-xl bg-[#141416] px-3 py-2.5 font-sans text-xs leading-5 text-[#d4d4d4] tabular-nums" data-chapter-list>
            {list}
          </pre>
        ) : null}
        <button
          className="inline-flex h-[34px] items-center justify-center gap-1.5 rounded-lg bg-white px-3 text-[12.5px] font-extrabold text-black transition hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-45"
          type="button"
          disabled={chapters.length === 0}
          onClick={() => {
            void navigator.clipboard.writeText(list).then(() => setCopied(true), () => undefined);
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "Copied" : "Copy chapters"}
        </button>
      </section>

      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-[#f5f5f5]">Put chapters in the MP4</div>
          <div className="mt-0.5 text-xs text-[#8a8a8a]">
            {props.embedChapters ? "Players like VLC and QuickTime will show them." : "Chapters stay in the project only."}
          </div>
        </div>
        <Switch on={props.embedChapters} label="Put chapters in the MP4" onChange={props.onEmbedChaptersChange} />
      </div>
    </div>
  );
}

function SectionLabel(props: { children: string }) {
  return <span className="text-xs font-extrabold uppercase tracking-[0.05em] text-[#62748e]">{props.children}</span>;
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
