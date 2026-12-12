/**
 * AI assistant tool: tell an AI what to change. Pick a coding tool on this
 * computer (Claude Code, Codex CLI, Gemini CLI) or a model (Gemini, GPT, a
 * local Ollama model) from the engine menu. Every engine inspects the
 * timeline, runs local analysis and applies edits through the same guarded
 * pipeline; edits land on the timeline while you watch and each one can be
 * undone. The bar above the chat opens previous chats, starts a new chat or
 * deletes this one.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  ChevronDown,
  History,
  Loader2,
  Send,
  Settings2,
  Sparkles,
  SquarePen,
  Terminal,
  Trash2,
  X
} from "lucide-react";
import type {
  AssistantEngine,
  AssistantEngineReadiness,
  GeminiChatMessage,
  ProviderKeysView
} from "../../../shared/types";
import type { AssistantEngineReadinessMap } from "../useAssistantEngine";
import { ApiKeyPromptPill } from "./ApiKeyPromptPill";
import { ChatMessageBubble } from "./assistant/ChatMessageBubble";
import {
  AssistantEngineLogo,
  assistantEngineInfo,
  describeEngineSetup,
  modelEngines,
  readinessLook,
  toolEngines
} from "./assistant/assistantEngines";
import { chatTitle, formatChatWhen, type ArchivedChat } from "./assistant/useChatArchive";

const quickActions = [
  "Add zooms to the important moments",
  "Speed up the silent parts",
  "Remove filler words",
  "Add subtitles",
  "Add transitions between clips"
];

export type ClaudeAvailability = "checking" | "available" | "missing";

export function AssistantPanel(props: {
  projectId: string | null;
  /** Defaults to Gemini for callers that predate engine selection. */
  engine?: AssistantEngine;
  claudeAvailability?: ClaudeAvailability;
  engineStatuses?: AssistantEngineReadinessMap;
  onEngineChange?: (engine: AssistantEngine) => void;
  providerKeys: ProviderKeysView | null;
  messages: GeminiChatMessage[];
  sending: boolean;
  statusMessage: string | null;
  chatError: string | null;
  onSend: (message: string) => void;
  onCancel: () => void;
  /** Deletes the current chat. */
  onReset: () => void;
  onUndoEdit: () => void;
  onOpenAiSettings: () => void;
  chats?: ArchivedChat[];
  onNewChat?: () => void;
  onOpenChat?: (id: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const threadRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight });
  }, [props.messages.length, props.statusMessage]);

  const engine = props.engine ?? "gemini";
  const info = assistantEngineInfo[engine];
  const providerKeysLoading = props.providerKeys === null;
  const hasGeminiKey = props.providerKeys?.hasGeminiKey === true;

  function readinessOf(target: AssistantEngine): AssistantEngineReadiness {
    if (target === "claude" && props.claudeAvailability) {
      return props.claudeAvailability === "available"
        ? "ready"
        : props.claudeAvailability === "checking" ? "checking" : "missing";
    }
    if (target === "gemini") {
      return providerKeysLoading ? "checking" : hasGeminiKey ? "ready" : "setup";
    }
    if (target === "openai" && props.providerKeys) {
      return props.providerKeys.hasOpenAiKey ? "ready" : "setup";
    }
    return props.engineStatuses?.[target]?.readiness ?? "checking";
  }

  function detailOf(target: AssistantEngine): string {
    if (target === "gemini") return hasGeminiKey ? "Google · API key added" : "Google · no API key yet";
    if (target === "ollama") {
      const model = props.engineStatuses?.ollama?.detail;
      return model ? `Ollama · ${model}` : assistantEngineInfo.ollama.detail;
    }
    return assistantEngineInfo[target].detail;
  }

  const readiness = readinessOf(engine);
  const engineReady = readiness === "ready";
  const canSend =
    props.projectId !== null && !props.sending && engineReady && draft.trim().length > 0;
  const placeholder = engine === "claude" && readiness === "checking"
    ? "Looking for Claude Code…"
    : engine === "claude" && readiness === "missing"
      ? "Install Claude Code first…"
      : engine === "gemini" && providerKeysLoading
        ? "Loading Gemini settings…"
        : engine === "gemini" && !hasGeminiKey
          ? "Add a Gemini API key first…"
          : engine === "gemini"
            ? "Write a message"
            : readiness === "checking"
              ? `Looking for ${info.name}…`
              : engineReady
                ? `Tell ${info.short} what to change`
                : `Set up ${info.name} first…`;
  const setup = engine === "claude" || engine === "gemini" ? null : describeEngineSetup(engine, readiness);
  const hasChats = (props.chats?.length ?? 0) > 0;

  const submit = () => {
    if (!canSend) return;
    props.onSend(draft);
    setDraft("");
  };

  if (props.projectId === null) {
    return (
      <div className="rounded-lg border border-dashed border-white/10 p-4 text-center text-sm font-bold text-slate-400">
        Save the project once before chatting with the assistant.
      </div>
    );
  }

  const engineRow = (target: AssistantEngine) => {
    const look = readinessLook[readinessOf(target)];
    const selected = target === engine;
    return (
      <button
        className={`flex min-h-10 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-white transition-colors ${
          selected ? "bg-white/[0.07]" : "hover:bg-white/[0.045]"
        }`}
        type="button"
        role="option"
        aria-selected={selected}
        key={target}
        data-assistant-engine-option={target}
        onClick={() => {
          props.onEngineChange?.(target);
          setMenuOpen(false);
        }}
      >
        <span
          aria-hidden="true"
          className="grid size-6 flex-none place-items-center rounded-[7px]"
          style={{ background: assistantEngineInfo[target].tile }}
        >
          <AssistantEngineLogo engine={target} size={15} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-px">
          <strong className="truncate text-[0.72rem] font-bold leading-[15px]">{assistantEngineInfo[target].name}</strong>
          <span className="truncate text-[0.63rem] leading-[13px] text-[#8a8a8a]">{detailOf(target)}</span>
        </span>
        <span className={`inline-flex flex-none items-center gap-[5px] whitespace-nowrap rounded-full px-[7px] py-[3px] text-[0.59rem] font-bold ${look.className}`}>
          <span aria-hidden="true" className="size-[5px] rounded-full bg-current" />
          {look.label}
        </span>
      </button>
    );
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl bg-[#0e0e10] shadow-[inset_0_0_0_1px_rgb(255_255_255_/_0.05)]">
      {props.onEngineChange ? (
        <div className="relative m-2.5 mb-0 flex-none">
          <button
            className="flex h-11 w-full items-center gap-2 rounded-lg bg-white/[0.05] px-2.5 text-left text-white transition hover:bg-white/[0.07] disabled:opacity-50"
            type="button"
            aria-haspopup="listbox"
            aria-expanded={menuOpen}
            aria-label="Choose the AI that edits your video"
            data-assistant-engine={engine}
            disabled={props.sending}
            onClick={() => {
              setMenuOpen((open) => !open);
              setHistoryOpen(false);
              setDeleting(false);
            }}
          >
            <span
              aria-hidden="true"
              className="grid size-[26px] flex-none place-items-center rounded-[7px]"
              style={{ background: info.tile }}
            >
              <AssistantEngineLogo engine={engine} size={16} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-px">
              <strong className="truncate text-xs font-extrabold leading-[15px]">{info.name}</strong>
              <span className="truncate text-[0.63rem] leading-[13px] text-[#8a8a8a]">{detailOf(engine)}</span>
            </span>
            <ChevronDown className={`flex-none text-neutral-400 transition-transform ${menuOpen ? "rotate-180" : ""}`} size={15} />
          </button>
          {menuOpen ? (
            <div
              className="absolute inset-x-0 top-12 z-20 flex max-h-[26rem] flex-col gap-0.5 overflow-y-auto rounded-xl border border-white/10 bg-[#161618] p-1.5"
              role="listbox"
              aria-label="AI engines"
            >
              <div className="px-2 pb-1 pt-1.5 text-[0.59rem] font-bold uppercase tracking-[0.12em] text-neutral-500">Coding tools on this computer</div>
              {toolEngines.map(engineRow)}
              <div className="mt-1 px-2 pb-1 pt-1.5 text-[0.59rem] font-bold uppercase tracking-[0.12em] text-neutral-500">Models</div>
              {modelEngines.map(engineRow)}
              <div aria-hidden="true" className="mx-0.5 my-1 h-px bg-white/[0.08]" />
              <button
                className="flex h-8 items-center gap-2 rounded-lg px-2 text-left text-[0.69rem] font-bold text-neutral-300 transition hover:bg-white/[0.045] hover:text-white"
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  props.onOpenAiSettings();
                }}
              >
                <Settings2 size={13} /> Add or manage AI connections
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {engine === "claude" ? (
        readiness === "checking" ? (
          <p className="m-2.5 flex flex-none items-center gap-2 rounded-lg bg-white/[0.045] px-3 py-2 text-[0.68rem] text-neutral-400">
            <Loader2 className="animate-spin" size={12} /> Looking for Claude Code…
          </p>
        ) : readiness === "missing" ? (
          <div
            className="m-2.5 flex flex-none items-start gap-2.5 rounded-[10px] bg-white/[0.05] px-3 py-2.5 text-[0.69rem] leading-4 text-neutral-300 shadow-[inset_0_0_0_1px_rgb(255_255_255_/_0.08)]"
            data-claude-missing
          >
            <Terminal className="mt-0.5 shrink-0 text-neutral-400" size={13} />
            <span>
              Install Claude Code from claude.com/claude-code and sign in once by running
              <code className="mx-1 rounded bg-white/[0.08] px-1 text-white">claude</code>in a terminal. Then reopen this panel.
            </span>
          </div>
        ) : null
      ) : engine === "gemini" ? (
        providerKeysLoading ? (
          <p className="m-2.5 flex flex-none items-center gap-2 rounded-lg bg-white/[0.045] px-3 py-2 text-[0.68rem] text-neutral-400">
            <Loader2 className="animate-spin" size={12} /> Loading Gemini settings…
          </p>
        ) : !hasGeminiKey ? (
          <ApiKeyPromptPill
            className="m-2.5 flex-none"
            onClick={props.onOpenAiSettings}
            provider="gemini"
          >
            Add your Gemini API key to use the assistant
          </ApiKeyPromptPill>
        ) : null
      ) : readiness === "checking" ? (
        <p className="m-2.5 flex flex-none items-center gap-2 rounded-lg bg-white/[0.045] px-3 py-2 text-[0.68rem] text-neutral-400">
          <Loader2 className="animate-spin" size={12} /> Looking for {info.name}…
        </p>
      ) : setup ? (
        <div
          className="m-2.5 flex flex-none items-start gap-2.5 rounded-[10px] bg-white/[0.05] px-3 py-2.5 text-[0.69rem] leading-4 text-neutral-300 shadow-[inset_0_0_0_1px_rgb(255_255_255_/_0.08)]"
          data-assistant-engine-setup={engine}
        >
          <Terminal className="mt-0.5 shrink-0 text-neutral-400" size={13} />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <span>{setup.text}</span>
            <button
              className="h-7 self-start rounded-[7px] bg-white px-2.5 text-[0.69rem] font-extrabold text-[#111827] transition hover:bg-neutral-200"
              type="button"
              onClick={props.onOpenAiSettings}
            >
              {setup.action}
            </button>
          </div>
        </div>
      ) : null}

      {props.onNewChat ? (
        <div className="relative flex-none border-b border-white/[0.06] py-1.5 pl-3.5 pr-2">
          {deleting ? (
            <div
              className="-ml-1.5 flex min-h-7 items-center gap-1.5 rounded-[9px] bg-white/[0.05] py-1 pl-2.5 pr-1 shadow-[inset_0_0_0_1px_rgb(255_255_255_/_0.08)]"
              role="alertdialog"
              aria-label="Delete this chat?"
            >
              <span className="min-w-0 flex-1 text-[0.69rem] font-semibold leading-4 text-neutral-200">Delete this chat? It can’t be undone.</span>
              <button
                className="h-[26px] flex-none rounded-[7px] bg-white/[0.08] px-2.5 text-[0.66rem] font-semibold text-neutral-100 transition hover:bg-white/[0.12]"
                type="button"
                onClick={() => setDeleting(false)}
              >
                Cancel
              </button>
              <button
                className="h-[26px] flex-none rounded-[7px] bg-[#ff4b4b] px-2.5 text-[0.66rem] font-bold text-white transition hover:bg-[#ff6161]"
                type="button"
                data-assistant-confirm-delete
                onClick={() => {
                  setDeleting(false);
                  props.onReset();
                }}
              >
                Delete
              </button>
            </div>
          ) : (
            <div className="flex h-7 items-center gap-0.5">
              <span className="min-w-0 flex-1 truncate text-[0.72rem] font-semibold text-neutral-300" data-assistant-chat-title>
                {chatTitle(props.messages)}
              </span>
              <ChatIconButton
                label="Previous chats"
                active={historyOpen}
                onClick={() => {
                  setHistoryOpen((open) => !open);
                  setMenuOpen(false);
                }}
              >
                <History size={14} />
              </ChatIconButton>
              <ChatIconButton label="New chat" disabled={props.sending} onClick={() => {
                setHistoryOpen(false);
                props.onNewChat?.();
              }}>
                <SquarePen size={14} />
              </ChatIconButton>
              <ChatIconButton
                label="Delete this chat"
                disabled={props.messages.length === 0 || props.sending}
                onClick={() => {
                  setDeleting(true);
                  setHistoryOpen(false);
                  setMenuOpen(false);
                }}
              >
                <Trash2 size={14} />
              </ChatIconButton>
            </div>
          )}
          {historyOpen ? (
            <div
              className="absolute inset-x-2 top-[2.6rem] z-20 flex max-h-[19rem] flex-col gap-0.5 overflow-y-auto rounded-xl border border-white/10 bg-[#161618] p-1.5"
              role="listbox"
              aria-label="Previous chats"
              data-assistant-history
            >
              <div className="px-2 pb-1 pt-1.5 text-[0.59rem] font-bold uppercase tracking-[0.12em] text-neutral-500">Previous chats</div>
              {props.chats?.map((chat) => (
                <button
                  className="flex min-h-11 w-full flex-col justify-center gap-0.5 rounded-lg px-2 py-1.5 text-left text-white transition hover:bg-white/[0.06] disabled:opacity-50"
                  type="button"
                  role="option"
                  aria-selected={false}
                  key={chat.id}
                  disabled={props.sending}
                  onClick={() => {
                    setHistoryOpen(false);
                    props.onOpenChat?.(chat.id);
                  }}
                >
                  <strong className="max-w-full truncate text-[0.72rem] font-semibold leading-[15px]">{chatTitle(chat.messages)}</strong>
                  <span className="text-[0.63rem] leading-[13px] text-[#8a8a8a]">
                    {assistantEngineInfo[chat.engine].name} · {formatChatWhen(chat.updatedAt)}
                  </span>
                </button>
              ))}
              {!hasChats ? (
                <p className="m-0 px-2 pb-2 pt-1.5 text-[0.69rem] leading-4 text-[#8a8a8a]">No previous chats yet.</p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : props.messages.length > 0 ? (
        <div className="flex h-10 flex-none items-center justify-between border-b border-white/[0.06] px-3">
          <span className="text-[0.66rem] font-bold text-neutral-500">{info.name}</span>
          <button
            aria-label="Clear conversation"
            className="grid size-7 place-items-center rounded-full text-neutral-500 transition hover:bg-white/[0.06] hover:text-neutral-300"
            title="Clear conversation"
            type="button"
            onClick={props.onReset}
          >
            <Trash2 size={12} />
          </button>
        </div>
      ) : null}

      <div
        className="flex min-h-0 min-w-0 flex-1 flex-col gap-3.5 overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-3"
        data-assistant-thread
        ref={threadRef}
      >
        {props.messages.length === 0 ? (
          <div className="flex min-h-full min-w-0 flex-col justify-end gap-3 pb-1">
            <div className="max-w-[88%] rounded-2xl rounded-bl-[0.3rem] bg-[#252527] px-3 py-2.5 text-xs leading-[1.5] text-neutral-100">
              <p className="flex items-center gap-1.5 font-bold"><Sparkles size={13} /> What would you like to edit?</p>
              <p className="mt-1 text-neutral-400">
                {info.kind === "tool"
                  ? `${info.short} edits your timeline directly while you watch. Every edit can be undone.`
                  : "Choose a suggestion or write your own instruction."}
              </p>
            </div>
            <div className="flex min-w-0 flex-wrap gap-1.5">
              {quickActions.map((action) => (
                <button
                  className="min-w-0 rounded-full bg-white/[0.06] px-2.5 py-1.5 text-left text-[0.65rem] font-semibold text-neutral-300 transition hover:bg-white/[0.11] hover:text-white disabled:opacity-50"
                  type="button"
                  key={action}
                  disabled={props.sending || !engineReady}
                  onClick={() => props.onSend(action)}
                >
                  {action}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {props.messages.map((message) => (
          <ChatMessageBubble
            key={message.id}
            message={message}
            onUndoEdit={props.onUndoEdit}
          />
        ))}

        {props.sending ? (
          <div className="flex min-w-0 max-w-[88%] items-center gap-2 self-start rounded-2xl rounded-bl-[0.3rem] bg-[#252527] px-3 py-2.5 text-xs text-neutral-300">
            <Loader2 className="animate-spin" size={13} />
            <span className="min-w-0 break-words [overflow-wrap:anywhere]">
              {props.statusMessage ?? "Working…"}
            </span>
            <button
              aria-label="Stop generating"
              className="ml-1 rounded p-0.5 text-neutral-500 transition hover:bg-white/10 hover:text-white"
              type="button"
              title="Stop"
              onClick={props.onCancel}
            >
              <X size={12} />
            </button>
          </div>
        ) : null}

        {props.chatError ? (
          <section
            className="flex min-w-0 items-start gap-2.5 rounded-xl bg-white/[0.05] p-3 text-neutral-300 shadow-[inset_0_0_0_1px_rgb(255_255_255_/_0.08)]"
            role="alert"
            aria-live="assertive"
            data-assistant-error
          >
            <AlertCircle className="mt-0.5 shrink-0 text-[#ff6b6b]" size={15} />
            <div className="min-w-0">
              <strong className="block text-xs text-white">
                {info.name} couldn’t complete this request
              </strong>
              <p className="mt-1 break-words text-[0.68rem] leading-4 text-neutral-400 [overflow-wrap:anywhere]">
                {props.chatError}
              </p>
            </div>
          </section>
        ) : null}
      </div>

      <div
        className="flex min-w-0 flex-none items-end gap-2 border-t border-white/[0.06] bg-[#111113] p-3"
        data-assistant-composer
      >
        <textarea
          aria-label="Message the AI assistant"
          className="max-h-28 min-h-10 w-full min-w-0 resize-none rounded-xl bg-white/[0.07] px-3 py-2.5 text-xs font-semibold leading-5 text-white outline-none transition placeholder:text-neutral-500 focus:bg-white/[0.09] disabled:cursor-not-allowed disabled:opacity-60"
          placeholder={placeholder}
          rows={1}
          value={draft}
          disabled={props.sending || !engineReady}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <button
          aria-label="Send message"
          className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-black transition hover:bg-neutral-200 disabled:bg-white/[0.07] disabled:text-neutral-600"
          type="button"
          disabled={!canSend}
          onClick={submit}
          title="Send message"
        >
          <Send size={15} />
        </button>
      </div>
    </div>
  );
}

function ChatIconButton(props: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      className={`grid size-7 flex-none place-items-center rounded-lg transition disabled:pointer-events-none disabled:opacity-35 ${
        props.active ? "bg-white/[0.08] text-white" : "text-neutral-400 hover:bg-white/[0.07] hover:text-white"
      }`}
      type="button"
      aria-label={props.label}
      title={props.label}
      aria-expanded={props.label === "Previous chats" ? props.active : undefined}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}
