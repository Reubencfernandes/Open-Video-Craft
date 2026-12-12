/**
 * Subtitles tool › Transcript: the recording as text. Click a sentence to cut
 * it from video and mic (a ripple cut, like Clean up); click a cut sentence to
 * bring it back. Drag across words to cut, copy or mark just a phrase.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, Copy, RotateCcw, Scissors, Search, X } from "lucide-react";
import { getTranscriptText, searchTranscript } from "../../../shared/editor-domain";
import type { TranscriptSentenceView } from "../../../shared/editor-domain";

export type TranscriptViewProps = {
  sentences: TranscriptSentenceView[];
  cutSeconds: number;
  currentTime: number;
  onCut: (indexes: ReadonlySet<number>) => void;
  onRestore: (sentenceIds: string[] | null) => void;
  onSeek: (time: number) => void;
  onAddMarker: (time: number, title: string) => void;
};

export function TranscriptView(props: TranscriptViewProps) {
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<{ from: number; to: number } | null>(null);
  const drag = useRef<{ anchor: number; current: number; moved: boolean; sentenceId: string } | null>(null);
  const [dragRange, setDragRange] = useState<{ from: number; to: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const hits = useMemo(() => searchTranscript(props.sentences, query), [props.sentences, query]);
  const hitIndexes = useMemo(() => new Set(hits.map((hit) => hit.index)), [hits]);
  const cutCount = props.sentences.filter((sentence) => sentence.cut).length;
  const anyCut = props.sentences.some((sentence) => sentence.cut || sentence.partlyCut);
  const shownRange = dragRange ?? selection;
  const chosen = useMemo(() => {
    const indexes = new Set<number>();
    if (shownRange) for (let index = shownRange.from; index <= shownRange.to; index += 1) indexes.add(index);
    return indexes;
  }, [shownRange]);
  const words = useMemo(() => props.sentences.flatMap((sentence) => sentence.words), [props.sentences]);
  const selectionEndSentence = selection
    ? props.sentences.find((sentence) => sentence.words.some((word) => word.index === selection.to))?.id ?? null
    : null;

  useEffect(() => {
    const finish = () => {
      const current = drag.current;
      drag.current = null;
      setDragRange(null);
      if (!current) return;
      if (current.moved) {
        setSelection({ from: Math.min(current.anchor, current.current), to: Math.max(current.anchor, current.current) });
        return;
      }
      // A plain click: cut the sentence, or bring back what was cut from it.
      setSelection(null);
      const sentence = props.sentences.find((item) => item.id === current.sentenceId);
      if (!sentence) return;
      if (sentence.cut || sentence.partlyCut) props.onRestore([sentence.id]);
      else props.onCut(new Set(sentence.words.map((word) => word.index)));
    };
    window.addEventListener("pointerup", finish);
    return () => window.removeEventListener("pointerup", finish);
  }, [props]);

  const firstTime = (range: { from: number; to: number }) =>
    words.find((word) => word.index >= range.from && word.index <= range.to && word.start !== null)?.start ?? null;

  return (
    <div className="grid min-h-0 content-start gap-3" data-transcript-view>
      <label className="flex h-9 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 focus-within:border-white/25">
        <Search className="shrink-0 text-neutral-500" size={14} />
        <input
          className="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-neutral-500"
          placeholder="Search the recording"
          value={query}
          aria-label="Search the recording"
          data-transcript-search
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => event.stopPropagation()}
        />
        {query ? (
          <>
            <span className="shrink-0 text-[11.5px] font-semibold text-[#8a8a8a]" data-transcript-hits>{hits.length} found</span>
            <button className="grid size-5 place-items-center rounded text-neutral-500 hover:text-white" type="button" aria-label="Clear search" onClick={() => setQuery("")}>
              <X size={12} />
            </button>
          </>
        ) : null}
      </label>
      {hits.length > 0 ? (
        <div className="grid gap-0.5" data-transcript-results>
          <span className="text-[11.5px] text-[#8a8a8a]">Click a result to jump there.</span>
          {hits.slice(0, 12).map((hit) => {
            const around = words.filter((word) => word.index >= hit.index - 3 && word.index <= hit.index + 3);
            return (
              <button
                key={hit.index}
                className="flex min-w-0 items-baseline gap-2 rounded-md px-1.5 py-1 text-left hover:bg-white/[0.06] disabled:opacity-45"
                type="button"
                disabled={hit.time === null}
                title={hit.time === null ? "This part is cut" : undefined}
                onClick={() => hit.time !== null && props.onSeek(hit.time)}
              >
                <span className="w-9 shrink-0 text-[11px] font-semibold tabular-nums text-[#8a8a8a]">{hit.time === null ? "cut" : formatTime(hit.time)}</span>
                <span className="min-w-0 truncate text-[12px] text-[#cbd5e1]">
                  {around[0]?.index > 0 ? "…" : ""}
                  {around.map((word, position) => (
                    <Fragment key={word.index}>
                      {position > 0 ? " " : ""}
                      {word.index === hit.index ? <mark className="rounded-sm bg-[#ff4b4b]/30 px-0.5 text-white">{word.text}</mark> : word.text}
                    </Fragment>
                  ))}
                  …
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      <p className="m-0 text-[11.5px] leading-4 text-[#8a8a8a]">Click a sentence to cut it. Click again to bring it back. Drag across words to cut a phrase.</p>
      <div className="grid select-none gap-1" data-transcript-sentences>
        {props.sentences.map((sentence) => (
          <div key={sentence.id} className="grid gap-1">
            <div
              className={`group grid cursor-pointer grid-cols-[38px_1fr] gap-2 rounded-lg px-2 py-1.5 transition ${sentence.cut ? "bg-white/[0.02]" : "hover:bg-white/[0.05]"}`}
              data-transcript-sentence={sentence.id}
              data-cut={sentence.cut ? "all" : sentence.partlyCut ? "some" : "none"}
              title={sentence.cut || sentence.partlyCut ? "Click to bring it back" : "Click to cut this sentence"}
            >
              <button
                className="self-start pt-px text-left text-[11px] font-semibold tabular-nums text-[#8a8a8a] hover:text-white disabled:hover:text-[#8a8a8a]"
                type="button"
                disabled={sentence.start === null}
                aria-label={sentence.start === null ? "Cut" : `Jump to ${formatTime(sentence.start)}`}
                onClick={() => sentence.start !== null && props.onSeek(sentence.start)}
              >
                {sentence.start === null ? "cut" : formatTime(sentence.start)}
              </button>
              <p className="m-0 text-[13px] leading-5">
                {sentence.words.map((word, position) => {
                  const isCut = word.start === null;
                  const playing = !isCut && props.currentTime >= word.start! && props.currentTime < word.end!;
                  return (
                    <Fragment key={word.index}>
                      {position > 0 ? " " : ""}
                      <span
                        className={[
                          "rounded-[3px]",
                          isCut ? "text-[#6b6b6b] line-through decoration-[#ff4b4b]/70" : "text-[#e5e5e5]",
                          chosen.has(word.index) ? "bg-[#3b82f6]/45 text-white" : "",
                          hitIndexes.has(word.index) && !chosen.has(word.index) ? "bg-[#ff4b4b]/25 text-white" : "",
                          playing ? "underline decoration-white/60 underline-offset-[3px]" : ""
                        ].join(" ")}
                        data-word={word.index}
                        onPointerDown={(event) => {
                          if (event.button !== 0) return;
                          drag.current = { anchor: word.index, current: word.index, moved: false, sentenceId: sentence.id };
                        }}
                        onPointerEnter={() => {
                          const current = drag.current;
                          if (!current || current.current === word.index) return;
                          current.current = word.index;
                          current.moved = true;
                          setDragRange({ from: Math.min(current.anchor, word.index), to: Math.max(current.anchor, word.index) });
                        }}
                      >
                        {word.text}
                      </span>
                    </Fragment>
                  );
                })}
              </p>
            </div>
            {selection && selectionEndSentence === sentence.id ? (
              <div className="ml-[46px] flex w-fit items-center gap-0.5 rounded-lg bg-[#1c1c1f] p-1 shadow-[0_8px_24px_rgb(0_0_0_/_0.4),inset_0_0_0_1px_rgb(255_255_255_/_0.1)]" data-word-toolbar>
                {words.some((word) => chosen.has(word.index) && word.start !== null) ? (
                  <ToolbarButton
                    label="Cut"
                    icon={<Scissors size={13} />}
                    onClick={() => {
                      props.onCut(chosen);
                      setSelection(null);
                    }}
                  />
                ) : (
                  <ToolbarButton
                    label="Bring back"
                    icon={<RotateCcw size={13} />}
                    onClick={() => {
                      props.onRestore(props.sentences
                        .filter((sentence) => sentence.words.some((word) => chosen.has(word.index)))
                        .map((sentence) => sentence.id));
                      setSelection(null);
                    }}
                  />
                )}
                <ToolbarButton
                  label={copied ? "Copied" : "Copy"}
                  icon={<Copy size={13} />}
                  onClick={() => {
                    void navigator.clipboard.writeText(getTranscriptText(props.sentences, chosen)).then(() => {
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 1200);
                    });
                  }}
                />
                <ToolbarButton
                  label="Add marker"
                  icon={<Bookmark size={13} />}
                  disabled={firstTime(selection) === null}
                  onClick={() => {
                    const time = firstTime(selection);
                    if (time === null) return;
                    props.onAddMarker(time, getTranscriptText(props.sentences, chosen).slice(0, 60));
                    setSelection(null);
                  }}
                />
                <button className="grid size-7 place-items-center rounded-md text-neutral-500 hover:bg-white/10 hover:text-white" type="button" aria-label="Clear selection" onClick={() => setSelection(null)}>
                  <X size={13} />
                </button>
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <div className="sticky bottom-0 flex items-center justify-between gap-3 rounded-lg bg-[#1c1c1f] px-3 py-2 shadow-[inset_0_0_0_1px_rgb(255_255_255_/_0.08)]" data-transcript-footer>
        <span className="min-w-0 truncate text-[12.5px] font-semibold text-[#cbd5e1]">
          Cut <span className="tabular-nums text-white">{formatTime(props.cutSeconds)}</span>
          <span className="text-[#8a8a8a]"> · {cutCount} {cutCount === 1 ? "sentence" : "sentences"}</span>
        </span>
        <button
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-white/10 px-2.5 text-[12px] font-bold text-white hover:enabled:bg-white/15 disabled:opacity-40"
          type="button"
          disabled={!anyCut}
          data-transcript-restore-all
          onClick={() => props.onRestore(null)}
        >
          <RotateCcw size={12} /> Restore all
        </button>
      </div>
    </div>
  );
}

function ToolbarButton(props: { label: string; icon: React.ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-bold text-white hover:enabled:bg-white/10 disabled:opacity-40"
      type="button"
      disabled={props.disabled}
      data-word-action={props.label.toLowerCase().replace(/\s+/g, "-")}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={props.onClick}
    >
      {props.icon}
      {props.label}
    </button>
  );
}

function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
}
