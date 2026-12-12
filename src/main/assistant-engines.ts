/**
 * Routes the editing assistant's chat to the engine the user picked: a
 * coding CLI on this computer (Claude Code, Codex, Gemini CLI) or a model
 * run by the built-in agent (Gemini, GPT, a local Ollama model). Every
 * engine edits through the same revision-checked tools and every edit can be
 * undone.
 */
import type {
  AssistantEngine,
  AssistantEngineStatus,
  GeminiChatMessage,
  GeminiChatUpdateEvent
} from "../shared/types";
import { resolveProviderExecutable } from "./ai-connection";
import { ClaudeCodeAgentManager, type CliAgentDriver } from "./claude-code-agent";
import { codexCliDriver, geminiCliDriver, isCliSignedIn } from "./cli-agent-drivers";
import os from "node:os";
import type { GeminiAgentManager } from "./gemini-agent";
import { listOllamaModels, ModelAgentManager } from "./model-agent";

interface ChatEngine {
  send(request: { projectId: string; message: string }): Promise<GeminiChatMessage[]>;
  getHistory(projectId: string): GeminiChatMessage[];
  cancel(projectId: string): boolean;
  reset(projectId: string): void;
  restore(projectId: string, messages: GeminiChatMessage[]): GeminiChatMessage[];
}

export class AssistantEngineRouter {
  private readonly engines = new Map<AssistantEngine, ChatEngine>();

  constructor(private readonly input: {
    userDataPath: string;
    electronExecutable: string;
    serverEntrypoint: string;
    resolveProject: (projectId: string) => { rootPath: string; name: string } | null;
    getClaudeManager: () => ClaudeCodeAgentManager;
    getGeminiManager: () => GeminiAgentManager;
    getGeminiKey: () => Promise<string | null>;
    getOpenAiKey: () => Promise<string | null>;
    onUpdate: (engine: AssistantEngine, event: GeminiChatUpdateEvent) => void;
    requestEditorFlush: () => void;
  }) {}

  engine(engine: AssistantEngine): ChatEngine {
    if (engine === "claude") return this.input.getClaudeManager();
    if (engine === "gemini") {
      const gemini = this.input.getGeminiManager();
      return {
        send: (request) => gemini.send({ ...request, includeVideo: true }),
        getHistory: (projectId) => gemini.getHistory(projectId),
        cancel: (projectId) => gemini.cancel(projectId),
        reset: (projectId) => gemini.reset(projectId),
        restore: (projectId, messages) => gemini.restore(projectId, messages)
      };
    }
    let existing = this.engines.get(engine);
    if (!existing) {
      existing = engine === "codex" || engine === "gemini-cli"
        ? this.createCliEngine(engine, engine === "codex" ? codexCliDriver : geminiCliDriver)
        : new ModelAgentManager({
            provider: engine,
            userDataPath: this.input.userDataPath,
            getApiKey: engine === "openai" ? this.input.getOpenAiKey : async () => null,
            onUpdate: (event) => this.input.onUpdate(engine, event),
            requestEditorFlush: this.input.requestEditorFlush
          });
      this.engines.set(engine, existing);
    }
    return existing;
  }

  /** Stop running CLI processes, e.g. when the app quits. */
  cancelAll(): void {
    for (const engine of this.engines.values()) {
      if (engine instanceof ClaudeCodeAgentManager) engine.cancelAll();
    }
  }

  async getStatuses(): Promise<AssistantEngineStatus[]> {
    const cli = async (engine: AssistantEngine, name: "claude" | "codex" | "gemini"): Promise<AssistantEngineStatus> => {
      const executable = await resolveProviderExecutable(name).catch(() => null);
      if (!executable) return { engine, readiness: "missing", detail: null };
      // Claude Code reports sign-in problems clearly on the first message.
      const signedIn = name === "claude" || await isCliSignedIn(name, os.homedir()).catch(() => true);
      return { engine, readiness: signedIn ? "ready" : "setup", detail: null };
    };
    const [claude, codex, geminiCli, geminiKey, openAiKey, ollamaModels] = await Promise.all([
      cli("claude", "claude"),
      cli("codex", "codex"),
      cli("gemini-cli", "gemini"),
      this.input.getGeminiKey().catch(() => null),
      this.input.getOpenAiKey().catch(() => null),
      listOllamaModels(fetch)
    ]);
    return [
      claude,
      codex,
      geminiCli,
      { engine: "gemini", readiness: geminiKey ? "ready" : "setup", detail: null },
      { engine: "openai", readiness: openAiKey ? "ready" : "setup", detail: null },
      {
        engine: "ollama",
        readiness: ollamaModels === null ? "missing" : ollamaModels.length === 0 ? "setup" : "ready",
        detail: ollamaModels?.[0] ?? null
      }
    ];
  }

  private createCliEngine(engine: AssistantEngine, driver: CliAgentDriver): ClaudeCodeAgentManager {
    return new ClaudeCodeAgentManager({
      userDataPath: this.input.userDataPath,
      electronExecutable: this.input.electronExecutable,
      serverEntrypoint: this.input.serverEntrypoint,
      resolveProject: this.input.resolveProject,
      onUpdate: (event) => this.input.onUpdate(engine, event),
      requestEditorFlush: this.input.requestEditorFlush,
      driver
    });
  }
}
