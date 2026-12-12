/**
 * Built-in editing agent for models reached over an OpenAI-compatible chat
 * API: OpenAI's GPT models with the user's key, and a local Ollama model
 * (Ollama serves the same API on 127.0.0.1, so the video never leaves the
 * computer). Both run the shared editor tools in this process, exactly like
 * the Gemini agent, so every edit is revision-checked and undoable.
 */
import { randomUUID } from "node:crypto";
import {
  EditorToolRunner,
  editorAgentInstructions,
  editorToolDeclarations,
  type EditorToolSession
} from "./editor-agent-tools";
import type { GeminiChatMessage, GeminiChatUpdateEvent } from "../shared/types";

export type ModelAgentProvider = "openai" | "ollama";

const openAiBase = "https://api.openai.com/v1";
export const ollamaBase = "http://127.0.0.1:11434";
const maxToolTurns = 10;
const maxHistoryMessages = 60;
const requestTimeoutMs = 5 * 60_000;

/** Newest first; the first one the account can use is picked. */
const preferredOpenAiModels = ["gpt-5.2", "gpt-5.1", "gpt-5", "gpt-4.1", "gpt-4o"];

type ChatRole = "system" | "user" | "assistant" | "tool";

interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ChatTurn {
  role: ChatRole;
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

interface ModelSession extends EditorToolSession {
  history: ChatTurn[];
  messages: GeminiChatMessage[];
  abort: AbortController | null;
}

export const openAiTools = editorToolDeclarations.map((tool) => ({
  type: "function" as const,
  function: { name: tool.name, description: tool.description, parameters: tool.parameters }
}));

export class ModelAgentManager {
  private readonly sessions = new Map<string, ModelSession>();
  private readonly tools: EditorToolRunner;
  /** The model picked for one API key; cleared when a request fails. */
  private resolvedModel: { apiKey: string | null; model: string } | null = null;

  constructor(
    private readonly input: {
      provider: ModelAgentProvider;
      userDataPath: string;
      /** OpenAI key; Ollama needs none. */
      getApiKey: () => Promise<string | null>;
      onUpdate: (event: GeminiChatUpdateEvent) => void;
      requestEditorFlush: () => void;
      fetchImpl?: typeof fetch;
    }
  ) {
    this.tools = new EditorToolRunner(input);
  }

  private get label() {
    return this.input.provider === "openai" ? "GPT" : "The local model";
  }

  getHistory(projectId: string): GeminiChatMessage[] {
    return this.sessions.get(projectId)?.messages ?? [];
  }

  reset(projectId: string): void {
    this.sessions.get(projectId)?.abort?.abort();
    this.sessions.delete(projectId);
  }

  cancel(projectId: string): boolean {
    const session = this.sessions.get(projectId);
    if (!session?.abort) return false;
    session.abort.abort();
    return true;
  }

  /** Continue an earlier chat: the model sees its text turns again. */
  restore(projectId: string, messages: GeminiChatMessage[]): GeminiChatMessage[] {
    this.reset(projectId);
    const session = this.getSession(projectId);
    session.messages = messages.slice(-maxHistoryMessages);
    session.history = session.messages.map((message) => ({
      role: message.role === "user" ? "user" : "assistant",
      content: message.text
    }));
    return session.messages;
  }

  async send(request: { projectId: string; message: string }): Promise<GeminiChatMessage[]> {
    const apiKey = await this.input.getApiKey();
    if (this.input.provider === "openai" && !apiKey) {
      throw new Error("No OpenAI API key is saved. Add one in Set up AI connections.");
    }
    const session = this.getSession(request.projectId);
    if (session.abort) throw new Error(`${this.label} is still working on the previous message.`);

    const control = new AbortController();
    session.abort = control;
    const historyLength = session.history.length;
    const userMessage: GeminiChatMessage = {
      id: randomUUID(), role: "user", text: request.message, createdAt: Date.now(),
      editSummary: null, editId: null
    };
    session.messages.push(userMessage);
    session.history.push({ role: "user", content: request.message });
    const update = (status: GeminiChatUpdateEvent["status"], message: string | null = null) =>
      this.input.onUpdate({ projectId: request.projectId, status, message });

    let mutation: string | null = null;
    try {
      update("thinking", this.input.provider === "ollama" ? "Starting the local model…" : null);
      const model = await this.resolveModel(apiKey, control.signal);
      let editSummary: string | null = null;
      let editId: string | null = null;
      let text = "";

      for (let turn = 0; turn < maxToolTurns; turn += 1) {
        const reply = await this.complete(model, apiKey, session.history, control.signal);
        session.history.push(reply);
        const calls = reply.tool_calls ?? [];
        if (calls.length === 0) {
          text = (reply.content ?? "").trim();
          break;
        }
        for (const call of calls) {
          const outcome = await this.tools.execute(
            request.projectId,
            session,
            { name: call.function.name, args: parseArguments(call.function.arguments) },
            update
          );
          if (outcome.mutation) mutation = outcome.mutation;
          if (outcome.appliedEdit) {
            editSummary = outcome.appliedEdit.summary;
            editId = outcome.appliedEdit.editId;
          }
          session.history.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify(outcome.response).slice(0, 60_000)
          });
        }
        if (turn === maxToolTurns - 1) {
          text = "I ran out of steps before finishing. Try a more specific request.";
        }
      }

      session.messages.push({
        id: randomUUID(), role: "assistant", text: text || "Done.", createdAt: Date.now(),
        editSummary, editId
      });
      trim(session);
      update("done");
      return session.messages;
    } catch (error) {
      // Drop the unanswered turn, but keep a note when the project changed.
      session.history = session.history.slice(0, historyLength);
      if (mutation) {
        session.history.push({ role: "user", content: request.message });
        session.history.push({ role: "assistant", content: mutation });
      } else {
        session.messages = session.messages.filter((message) => message !== userMessage);
      }
      const message = control.signal.aborted
        ? "The request was stopped."
        : error instanceof Error ? error.message : String(error);
      update("error", message);
      throw new Error(message);
    } finally {
      session.abort = null;
    }
  }

  private async complete(
    model: string,
    apiKey: string | null,
    history: ChatTurn[],
    signal: AbortSignal
  ): Promise<ChatTurn> {
    const base = this.input.provider === "openai" ? openAiBase : `${ollamaBase}/v1`;
    const timeout = AbortSignal.timeout(requestTimeoutMs);
    const response = await this.fetch(`${base}/chat/completions`, {
      method: "POST",
      signal: AbortSignal.any([signal, timeout]),
      headers: {
        "Content-Type": "application/json",
        ...(apiKey && this.input.provider === "openai" ? { Authorization: `Bearer ${apiKey}` } : {})
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: editorAgentInstructions }, ...history],
        tools: openAiTools
      })
    });
    if (!response.ok) {
      // The key may have lost the model, or the local model was removed.
      this.resolvedModel = null;
      throw new Error(await describeHttpError(this.input.provider, response));
    }
    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null; tool_calls?: ToolCall[] } }>;
    };
    const message = body.choices?.[0]?.message;
    if (!message) throw new Error(`${this.label} returned an empty response.`);
    return {
      role: "assistant",
      content: message.content ?? null,
      ...(message.tool_calls?.length ? { tool_calls: message.tool_calls } : {})
    };
  }

  private async resolveModel(apiKey: string | null, signal: AbortSignal): Promise<string> {
    if (this.resolvedModel && this.resolvedModel.apiKey === apiKey) return this.resolvedModel.model;
    const model = this.input.provider === "openai"
      ? await pickOpenAiModel(this.fetch, apiKey ?? "", signal)
      : await pickOllamaModel(this.fetch, signal);
    this.resolvedModel = { apiKey, model };
    return model;
  }

  private get fetch(): typeof fetch {
    return this.input.fetchImpl ?? fetch;
  }

  private getSession(projectId: string): ModelSession {
    let session = this.sessions.get(projectId);
    if (!session) {
      session = { history: [], messages: [], abort: null, lastEdit: null };
      this.sessions.set(projectId, session);
    }
    return session;
  }
}

function parseArguments(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || "{}") as unknown;
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** Keep whole turns: never start the history on a tool result. */
function trim(session: ModelSession) {
  if (session.messages.length > maxHistoryMessages) {
    session.messages = session.messages.slice(-maxHistoryMessages);
  }
  if (session.history.length > maxHistoryMessages * 3) {
    let start = session.history.length - maxHistoryMessages * 3;
    while (start < session.history.length && session.history[start].role !== "user") start += 1;
    session.history = session.history.slice(start);
  }
}

export async function pickOpenAiModel(fetchImpl: typeof fetch, apiKey: string, signal: AbortSignal): Promise<string> {
  const response = await fetchImpl(`${openAiBase}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal
  });
  if (!response.ok) throw new Error(await describeHttpError("openai", response));
  const body = (await response.json()) as { data?: Array<{ id?: string }> };
  const ids = new Set((body.data ?? []).map((model) => model.id).filter((id): id is string => Boolean(id)));
  const preferred = preferredOpenAiModels.find((id) => ids.has(id));
  if (preferred) return preferred;
  const anyGpt = [...ids].filter((id) => /^gpt-\d/.test(id) && !/audio|realtime|transcribe|tts|image|search/.test(id)).sort().at(-1);
  if (anyGpt) return anyGpt;
  throw new Error("This OpenAI key has no GPT chat model available.");
}

/** The first installed Ollama model that supports tool calls. */
export async function pickOllamaModel(fetchImpl: typeof fetch, signal: AbortSignal): Promise<string> {
  const models = await listOllamaModels(fetchImpl, signal);
  if (models === null) {
    throw new Error("Ollama isn't running on this computer. Install it from ollama.com, then pull a model with tool support, such as qwen3.");
  }
  for (const name of models) {
    if (await ollamaModelSupportsTools(fetchImpl, name, signal)) return name;
  }
  throw new Error(
    models.length === 0
      ? "Ollama has no models yet. Run `ollama pull qwen3` in a terminal, then try again."
      : "None of your Ollama models support tool calls. Run `ollama pull qwen3` in a terminal, then try again."
  );
}

/** Installed Ollama model names, or null when Ollama isn't reachable. */
export async function listOllamaModels(fetchImpl: typeof fetch, signal?: AbortSignal): Promise<string[] | null> {
  try {
    const response = await fetchImpl(`${ollamaBase}/api/tags`, {
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(2500)]) : AbortSignal.timeout(2500)
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { models?: Array<{ name?: string; model?: string }> };
    return (body.models ?? []).map((model) => model.name ?? model.model ?? "").filter(Boolean);
  } catch {
    return null;
  }
}

async function ollamaModelSupportsTools(fetchImpl: typeof fetch, model: string, signal: AbortSignal) {
  try {
    const response = await fetchImpl(`${ollamaBase}/api/show`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model })
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { capabilities?: string[] };
    return (body.capabilities ?? []).includes("tools");
  } catch {
    return false;
  }
}

async function describeHttpError(provider: ModelAgentProvider, response: Response): Promise<string> {
  const detail = await response.text().then((text) => text.slice(0, 300)).catch(() => "");
  const apiMessage = (() => {
    try {
      const parsed = JSON.parse(detail) as { error?: { message?: string } | string };
      return typeof parsed.error === "string" ? parsed.error : parsed.error?.message ?? null;
    } catch {
      return null;
    }
  })();
  if (provider === "openai") {
    if (response.status === 401 || response.status === 403) return "OpenAI rejected the API key. Check it in Set up AI connections.";
    if (response.status === 429) return "OpenAI's rate limit or quota was reached. Wait a moment, or check your OpenAI billing.";
    if (response.status >= 500) return "OpenAI is temporarily unavailable. Wait a moment and try again.";
    return apiMessage ?? `OpenAI request failed (HTTP ${response.status}).`;
  }
  return apiMessage ?? `The local model request failed (HTTP ${response.status}).`;
}
