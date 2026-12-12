/** Names, brand logos and setup copy for every assistant engine. */
import ClaudeCodeIcon from "@lobehub/icons/es/ClaudeCode/components/Color";
import CodexIcon from "@lobehub/icons/es/Codex/components/Color";
import GeminiCliIcon from "@lobehub/icons/es/GeminiCLI/components/Color";
import GeminiIcon from "@lobehub/icons/es/Gemini/components/Color";
import OpenAiIcon from "@lobehub/icons/es/OpenAI/components/Mono";
import OllamaIcon from "@lobehub/icons/es/Ollama/components/Mono";
import type { AssistantEngine, AssistantEngineReadiness } from "../../../../shared/types";

export type AssistantEngineInfo = {
  id: AssistantEngine;
  name: string;
  /** Used in "Tell Claude what to change". */
  short: string;
  kind: "tool" | "model";
  detail: string;
  tile: string;
};

export const assistantEngineInfo: Record<AssistantEngine, AssistantEngineInfo> = {
  claude: { id: "claude", name: "Claude Code", short: "Claude", kind: "tool", detail: "Anthropic · your CLI", tile: "rgb(217 119 87 / 0.1)" },
  codex: { id: "codex", name: "Codex CLI", short: "Codex", kind: "tool", detail: "OpenAI · your CLI", tile: "rgb(255 255 255 / 0.045)" },
  "gemini-cli": { id: "gemini-cli", name: "Gemini CLI", short: "Gemini", kind: "tool", detail: "Google · your CLI", tile: "rgb(255 255 255 / 0.045)" },
  gemini: { id: "gemini", name: "Gemini", short: "Gemini", kind: "model", detail: "Google · API key", tile: "rgb(255 255 255 / 0.045)" },
  openai: { id: "openai", name: "GPT", short: "GPT", kind: "model", detail: "OpenAI API", tile: "rgb(255 255 255 / 0.045)" },
  ollama: { id: "ollama", name: "Local model", short: "the model", kind: "model", detail: "Ollama on this computer", tile: "rgb(255 255 255 / 0.045)" }
};

export const toolEngines: AssistantEngine[] = ["claude", "codex", "gemini-cli"];
export const modelEngines: AssistantEngine[] = ["gemini", "openai", "ollama"];

export function AssistantEngineLogo(props: { engine: AssistantEngine; size: number }) {
  switch (props.engine) {
    case "claude": return <ClaudeCodeIcon size={props.size} />;
    case "codex": return <CodexIcon size={props.size} />;
    case "gemini-cli": return <GeminiCliIcon size={props.size} />;
    case "gemini": return <GeminiIcon size={props.size} />;
    case "openai": return <OpenAiIcon size={props.size} />;
    case "ollama": return <OllamaIcon size={props.size} />;
  }
}

export const readinessLook: Record<AssistantEngineReadiness, { label: string; className: string }> = {
  ready: { label: "Ready", className: "bg-emerald-400/[0.12] text-emerald-300" },
  checking: { label: "Checking", className: "bg-white/[0.06] text-neutral-400" },
  setup: { label: "Set up", className: "bg-amber-400/[0.12] text-amber-300" },
  missing: { label: "Not installed", className: "bg-white/[0.06] text-neutral-400" }
};

/** What the panel says when the chosen engine can't run yet. */
export function describeEngineSetup(engine: AssistantEngine, readiness: AssistantEngineReadiness): { text: string; action: string } | null {
  if (readiness === "ready" || readiness === "checking") return null;
  switch (engine) {
    case "codex":
      return readiness === "setup"
        ? { text: "Codex CLI isn’t signed in. Run codex login in a terminal once, then reopen this panel.", action: "Manage AI connections" }
        : { text: "Codex CLI isn’t installed on this computer. Install it with npm install -g @openai/codex, run codex login once, then reopen this panel.", action: "Manage AI connections" };
    case "gemini-cli":
      return readiness === "setup"
        ? { text: "Gemini CLI isn’t signed in. Run gemini in a terminal and sign in once, then reopen this panel.", action: "Manage AI connections" }
        : { text: "Gemini CLI isn’t installed on this computer. Install it with npm install -g @google/gemini-cli, sign in once by running gemini, then reopen this panel.", action: "Manage AI connections" };
    case "openai":
      return { text: "Add your OpenAI API key to edit with GPT. Same tools, same Undo.", action: "Add API key" };
    case "ollama":
      return readiness === "setup"
        ? { text: "Ollama has no models yet. Run ollama pull qwen3 in a terminal (any model with tool support works), then reopen this panel.", action: "Manage AI connections" }
        : { text: "Ollama isn’t running on this computer. Install it from ollama.com and pull a model with tool support. The video never leaves your computer.", action: "Manage AI connections" };
    default:
      return null;
  }
}
