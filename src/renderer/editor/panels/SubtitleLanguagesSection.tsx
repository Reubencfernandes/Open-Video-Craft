/**
 * Subtitles tool › Languages: the original plus translations made by the AI
 * engine picked in the AI tool. Click a language to preview it; a translation
 * opens side by side with the original so any line can be fixed by hand.
 */
import { useState } from "react";
import { AlertTriangle, Languages, LoaderCircle, Plus, X } from "lucide-react";
import {
  burnInLineLimit,
  countUntranslated,
  findLongLines,
  translationLanguages
} from "../../../shared/editor-domain";
import type { SubtitleSegment, SubtitleTranslation } from "../../../shared/editor-domain";
import type { AssistantEngine, AssistantEngineReadiness } from "../../../shared/types";
import { assistantEngineInfo, AssistantEngineLogo, modelEngines, toolEngines } from "./assistant/assistantEngines";

export type SubtitleLanguagesProps = {
  /** The spoken language's code, when known. */
  originalCode: string | null;
  originalName: string;
  subtitles: SubtitleSegment[];
  translations: SubtitleTranslation[];
  shown: string | null;
  /** A translation the AI engine is working on. */
  translating: { language: string; name: string } | null;
  error: string | null;
  engine: AssistantEngine;
  engineReadiness: (engine: AssistantEngine) => AssistantEngineReadiness;
  onShow: (language: string | null) => void;
  onTranslate: (language: { code: string; name: string }) => void;
  onRemove: (language: string) => void;
  onEngine: (engine: AssistantEngine) => void;
  onEditLine: (language: string, id: string, text: string) => void;
  onShorten: (language: string, ids: string[]) => void;
  onShowLine: (id: string) => void;
  onOpenAssistant: () => void;
};

export function SubtitleLanguagesSection(props: SubtitleLanguagesProps) {
  const [adding, setAdding] = useState(false);
  const shownTranslation = props.translations.find((item) => item.language === props.shown) ?? null;
  const taken = new Set([props.originalCode?.split("-")[0], ...props.translations.map((item) => item.language)]);
  const choices = translationLanguages.filter((language) => !taken.has(language.code));
  const busy = props.translating !== null;
  const readiness = props.engineReadiness(props.engine);
  const engineName = assistantEngineInfo[props.engine].name;

  return (
    <section className="grid gap-2.5" data-subtitle-languages>
      <span className="text-xs font-extrabold uppercase tracking-[0.05em] text-[#62748e]">Languages</span>
      <div className="grid gap-1" role="radiogroup" aria-label="Subtitle language to preview">
        <LanguageRow
          code={props.originalCode ?? "—"}
          name={props.originalName}
          detail="Spoken · detected"
          badge="Original"
          selected={props.shown === null}
          onClick={() => props.onShow(null)}
          data="original"
        />
        {props.translations.map((translation) => {
          const missing = countUntranslated(props.subtitles, translation);
          return (
            <LanguageRow
              key={translation.language}
              code={translation.language}
              name={translation.name}
              detail={missing > 0 ? `${missing} of ${props.subtitles.length} lines not translated` : "Translated"}
              selected={props.shown === translation.language}
              onClick={() => props.onShow(translation.language)}
              onRemove={() => props.onRemove(translation.language)}
              data={translation.language}
            />
          );
        })}
        {props.translating && !props.translations.some((item) => item.language === props.translating!.language) ? (
          <div className="flex min-h-11 items-center gap-2.5 rounded-lg bg-white/[0.04] px-2.5" data-language-pending>
            <CodeChip code={props.translating.language} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold text-white">{props.translating.name}</div>
              <div className="truncate text-[11.5px] text-[#8a8a8a]">Translating with {engineName}…</div>
            </div>
            <LoaderCircle className="shrink-0 animate-spin text-[#8a8a8a]" size={15} />
          </div>
        ) : null}
      </div>

      {adding ? (
        <div className="grid gap-1.5 rounded-lg bg-white/[0.04] p-2" data-add-language-menu>
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[12px] font-bold text-[#a3a3a3]">Translate into</span>
            <button className="grid size-6 place-items-center rounded-md text-neutral-400 hover:bg-white/10 hover:text-white" type="button" aria-label="Close" onClick={() => setAdding(false)}>
              <X size={13} />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1">
            {choices.map((language) => (
              <button
                key={language.code}
                className="flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-left text-[12.5px] font-semibold text-white hover:bg-white/10"
                type="button"
                data-add-language={language.code}
                onClick={() => {
                  setAdding(false);
                  props.onTranslate(language);
                }}
              >
                <span className="w-6 shrink-0 text-[10.5px] font-extrabold uppercase text-[#8a8a8a]">{language.code}</span>
                <span className="truncate">{language.name}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <button
          className="inline-flex h-[34px] items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
          type="button"
          disabled={busy || readiness !== "ready"}
          title={readiness !== "ready" ? `${engineName} isn't set up yet; set it up in the AI tool` : undefined}
          data-add-language-button
          onClick={() => setAdding(true)}
        >
          {busy ? <LoaderCircle className="animate-spin" size={14} /> : <Plus size={14} />} Add language
        </button>
      )}

      <div className="grid gap-1.5">
        <span className="text-[12.5px] font-semibold text-[#a3a3a3]">Translate with</span>
        <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Translate with">
          {[...toolEngines, ...modelEngines].map((engine) => {
            const ready = props.engineReadiness(engine) === "ready";
            const selected = props.engine === engine;
            return (
              <button
                key={engine}
                className={`flex h-9 min-w-0 items-center gap-1.5 rounded-md px-2 text-left text-[11.5px] font-bold transition disabled:cursor-not-allowed ${selected ? "bg-white/[0.12] text-white shadow-[inset_0_0_0_1.5px_#ff4b4b]" : "bg-white/[0.04] text-[#cbd5e1] hover:enabled:bg-white/[0.08]"} ${ready || selected ? "" : "opacity-45"}`}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={busy}
                title={ready ? assistantEngineInfo[engine].detail : `${assistantEngineInfo[engine].name}: not set up`}
                data-translate-engine={engine}
                onClick={() => props.onEngine(engine)}
              >
                <span className="grid size-4 shrink-0 place-items-center"><AssistantEngineLogo engine={engine} size={14} /></span>
                <span className="truncate">{assistantEngineInfo[engine].name}</span>
              </button>
            );
          })}
        </div>
        <p className="m-0 text-[11.5px] leading-4 text-[#8a8a8a]">
          Same engine as the AI assistant; the request shows in its chat.{" "}
          <button className="font-semibold text-[#f5f5f5] underline decoration-white/30 underline-offset-2 hover:decoration-white" type="button" onClick={props.onOpenAssistant}>
            Set up engines
          </button>
        </p>
      </div>
      {props.error ? <p className="m-0 text-[11.5px] leading-4 text-[#fca5a5]" role="alert">{props.error}</p> : null}

      {shownTranslation ? (
        <SideBySide
          subtitles={props.subtitles}
          translation={shownTranslation}
          originalName={props.originalName}
          busy={busy}
          onEditLine={(id, text) => props.onEditLine(shownTranslation.language, id, text)}
          onShorten={(ids) => props.onShorten(shownTranslation.language, ids)}
          onShowLine={props.onShowLine}
        />
      ) : null}
    </section>
  );
}

function SideBySide(props: {
  subtitles: SubtitleSegment[];
  translation: SubtitleTranslation;
  originalName: string;
  busy: boolean;
  onEditLine: (id: string, text: string) => void;
  onShorten: (ids: string[]) => void;
  onShowLine: (id: string) => void;
}) {
  const ordered = [...props.subtitles].sort((left, right) => left.start - right.start);
  const longIds = findLongLines(ordered, props.translation);
  const long = new Set(longIds);
  return (
    <div className="grid gap-2" data-side-by-side>
      <span className="mt-1 text-xs font-extrabold uppercase tracking-[0.05em] text-[#62748e]">Check side by side</span>
      <p className="m-0 -mt-1 text-[11.5px] leading-4 text-[#8a8a8a]">Fix any line by hand; the timing stays the same as the original.</p>
      {longIds.length > 0 ? (
        <div className="grid gap-2 rounded-lg bg-[#f59e0b]/[0.08] p-2.5 shadow-[inset_0_0_0_1px_rgb(245_158_11_/_0.25)]" data-long-lines>
          <div className="flex gap-2">
            <AlertTriangle className="mt-0.5 shrink-0 text-[#fbbf24]" size={14} />
            <div className="min-w-0">
              <div className="text-[12.5px] font-bold text-white">
                {longIds.length} {props.translation.name} {longIds.length === 1 ? "line is" : "lines are"} over {burnInLineLimit} characters
              </div>
              <div className="text-[11.5px] leading-4 text-[#a3a3a3]">They’ll wrap onto 2 lines when burned in.</div>
            </div>
          </div>
          <div className="flex gap-1.5 pl-[22px]">
            <button
              className="inline-flex h-7 items-center gap-1.5 rounded-md bg-white px-2.5 text-[12px] font-bold text-[#111827] disabled:opacity-50"
              type="button"
              disabled={props.busy}
              data-shorten-lines
              onClick={() => props.onShorten(longIds)}
            >
              <Languages size={13} /> Shorten them
            </button>
            <button
              className="inline-flex h-7 items-center rounded-md bg-white/10 px-2.5 text-[12px] font-bold text-white hover:bg-white/15"
              type="button"
              data-show-long-line
              onClick={() => props.onShowLine(longIds[0])}
            >
              Show me
            </button>
          </div>
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-x-2 px-0.5 text-[11px] font-extrabold uppercase tracking-[0.04em] text-[#8a8a8a]">
        <span className="truncate">{props.originalName}</span>
        <span className="truncate">{props.translation.name}</span>
      </div>
      <div className="grid gap-1">
        {ordered.map((subtitle) => (
          <div key={subtitle.id} className="grid grid-cols-2 gap-2 rounded-lg bg-white/[0.04] p-2" data-translation-row={subtitle.id}>
            <button
              className="min-w-0 text-left text-[12px] leading-4 text-[#a3a3a3] hover:text-white"
              type="button"
              title="Show this line in the preview"
              onClick={() => props.onShowLine(subtitle.id)}
            >
              {subtitle.text}
            </button>
            <TranslationInput
              value={props.translation.lines[subtitle.id] ?? ""}
              long={long.has(subtitle.id)}
              onCommit={(text) => props.onEditLine(subtitle.id, text)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Edits apply when the field loses focus, so typing doesn't add an undo step per key. */
function TranslationInput(props: { value: string; long: boolean; onCommit: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <textarea
      className={`min-h-8 w-full min-w-0 resize-none overflow-hidden rounded-md border bg-black/20 px-1.5 py-1 text-[12px] leading-4 text-white outline-none [field-sizing:content] focus:border-white/30 ${props.long ? "border-[#f59e0b]/60" : "border-white/10"} ${props.value ? "" : "placeholder:text-[#fca5a5]/70"}`}
      rows={1}
      value={draft ?? props.value}
      placeholder="Not translated"
      aria-label="Translated line"
      onFocus={() => setDraft(props.value)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== null && draft.trim() !== props.value) props.onCommit(draft.trim());
        setDraft(null);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          event.currentTarget.blur();
        }
        if (event.key === "Escape") {
          setDraft(null);
          event.currentTarget.blur();
        }
        event.stopPropagation();
      }}
    />
  );
}

function CodeChip(props: { code: string }) {
  return (
    <span className="grid h-6 min-w-8 shrink-0 place-items-center rounded-md bg-white/[0.08] px-1 text-[10.5px] font-extrabold uppercase text-[#cbd5e1]">
      {props.code}
    </span>
  );
}

function LanguageRow(props: {
  code: string;
  name: string;
  detail: string;
  badge?: string;
  selected: boolean;
  data: string;
  onClick: () => void;
  onRemove?: () => void;
}) {
  return (
    <div
      className={`group flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 transition ${props.selected ? "bg-white/[0.1] shadow-[inset_0_0_0_1.5px_#ff4b4b]" : "bg-white/[0.04] hover:bg-white/[0.07]"}`}
      data-language-row={props.data}
    >
      <button className="flex min-w-0 flex-1 items-center gap-2.5 self-stretch text-left" type="button" role="radio" aria-checked={props.selected} onClick={props.onClick}>
        <CodeChip code={props.code} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-white">{props.name}</span>
          <span className="block truncate text-[11.5px] text-[#8a8a8a]">{props.detail}</span>
        </span>
        {props.badge ? <span className="shrink-0 rounded-md bg-white/[0.08] px-1.5 py-0.5 text-[10.5px] font-extrabold text-[#cbd5e1]">{props.badge}</span> : null}
      </button>
      {props.onRemove ? (
        <button
          className="grid size-6 shrink-0 place-items-center rounded-md text-neutral-500 opacity-0 transition hover:bg-white/10 hover:text-white focus:opacity-100 group-hover:opacity-100"
          type="button"
          aria-label={`Remove ${props.name} subtitles`}
          data-remove-language={props.data}
          onClick={props.onRemove}
        >
          <X size={13} />
        </button>
      ) : null}
    </div>
  );
}
