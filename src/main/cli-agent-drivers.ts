/**
 * Codex CLI and Gemini CLI drivers for the in-app assistant. Like Claude
 * Code, each runs headlessly once per message with the bundled editor MCP
 * server as its only editing tool source, and its event stream is folded
 * into the same turn state (status, final reply, applied edits).
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  bareToolName,
  claudeMcpServerName,
  describeToolUse,
  parseToolResult,
  type ClaudeChatUpdateEvent,
  type ClaudeStreamState,
  type CliAgentDriver
} from "./claude-code-agent";

type TurnStatus = { status: ClaudeChatUpdateEvent["status"]; message: string | null } | null;

/** A TOML value for `codex -c key=value`; JSON strings are valid TOML strings. */
function toml(value: string | string[] | Record<string, string>): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => JSON.stringify(item)).join(",")}]`;
  return `{${Object.entries(value).map(([key, item]) => `${key}=${JSON.stringify(item)}`).join(",")}}`;
}

export function buildCodexArgs(input: {
  server: { command: string; args: string[]; env: Record<string, string> };
  resumeSessionId: string | null;
}): string[] {
  const key = `mcp_servers.${claudeMcpServerName}`;
  const options = [
    "--json",
    "--skip-git-repo-check",
    // No user config: none of the user's other MCP servers or profiles load.
    "--ignore-user-config",
    // Codex can't write files or reach the network; it edits only via the server.
    "-c", `sandbox_mode=${toml("read-only")}`,
    "-c", `approval_policy=${toml("never")}`,
    "-c", `${key}.command=${toml(input.server.command)}`,
    "-c", `${key}.args=${toml(input.server.args)}`,
    "-c", `${key}.env=${toml(input.server.env)}`
  ];
  return input.resumeSessionId
    ? ["exec", "resume", ...options, input.resumeSessionId, "-"]
    : ["exec", ...options, "-"];
}

type CodexItem = {
  id?: string;
  type?: string;
  text?: string;
  server?: string;
  tool?: string;
  arguments?: unknown;
  status?: string;
  result?: { content?: unknown; structured_content?: unknown } | null;
  error?: { message?: string } | string | null;
};

type CodexEvent = {
  type?: string;
  thread_id?: string;
  item?: CodexItem;
  error?: { message?: string } | string;
  message?: string;
};

/** Error text, unwrapping the JSON API error Codex nests inside its message. */
function errorText(value: { message?: string } | string | null | undefined): string | null {
  if (!value) return null;
  const text = typeof value === "string" ? value : value.message ?? null;
  if (!text || !text.trim().startsWith("{")) return text;
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    const inner = typeof parsed.error === "string" ? parsed.error : parsed.error?.message ?? parsed.message;
    return inner ?? text;
  } catch {
    return text;
  }
}

/** Fold one `codex exec --json` event into the turn state. */
export function applyCodexEvent(state: ClaudeStreamState, raw: unknown): TurnStatus {
  const event = raw as CodexEvent;
  switch (event.type) {
    case "thread.started":
      if (event.thread_id) state.sessionId = event.thread_id;
      return { status: "thinking", message: null };
    case "item.started": {
      const item = event.item;
      if (item?.type === "mcp_tool_call" && item.tool) {
        return describeToolUse(item.tool, (item.arguments ?? {}) as Record<string, unknown>);
      }
      return item?.type === "reasoning" ? { status: "thinking", message: null } : null;
    }
    case "item.completed": {
      const item = event.item;
      if (item?.type === "agent_message" && typeof item.text === "string") {
        state.finalText = item.text.trim();
        return null;
      }
      if (item?.type === "mcp_tool_call" && item.tool && !item.error && item.status !== "failed") {
        const tool = bareToolName(item.tool);
        const payload = (item.result?.structured_content as Record<string, unknown> | null | undefined)
          ?? parseToolResult(item.result?.content);
        if (tool === "apply_edit_plan" && payload && !("error" in payload)) {
          state.edits.push({
            editId: typeof payload.editId === "string" ? payload.editId : null,
            summary: typeof payload.summary === "string"
              ? payload.summary
              : typeof (item.arguments as { summary?: unknown } | undefined)?.summary === "string"
                ? (item.arguments as { summary: string }).summary
                : "Applied an edit"
          });
        } else if (tool === "undo_agent_edit" && payload) {
          state.edits.push({ editId: null, summary: "Undid the last AI edit" });
        }
        return { status: "thinking", message: null };
      }
      return null;
    }
    case "turn.failed":
      state.isError = true;
      state.errorMessage = describeCodexError(errorText(event.error) ?? state.errorMessage);
      return null;
    case "error":
      // Codex may retry after this; only turn.failed ends the turn. Keep the
      // text in case the process exits without a reply.
      state.errorMessage = describeCodexError(errorText(event.message ?? event.error));
      return null;
    default:
      return null;
  }
}

export function describeCodexError(text: string | null | undefined): string {
  const detail = text?.trim() ?? "";
  if (/model is not supported|model_not_found/i.test(detail)) {
    return `Codex can't use that model with your account. ${detail}`;
  }
  if (/not logged in|login|unauthori[sz]ed|401|api key/i.test(detail)) {
    return "Codex is not signed in. Open a terminal, run `codex login`, then try again.";
  }
  if (/usage limit|rate limit|429|quota/i.test(detail)) {
    return "Codex is busy or your usage limit was reached. Wait a moment and try again.";
  }
  return detail || "Codex could not complete the request.";
}

export const codexCliDriver: CliAgentDriver = {
  cli: "codex",
  label: "Codex",
  resumable: true,
  async prepareTurn(input) {
    return { args: buildCodexArgs(input) };
  },
  applyEvent: applyCodexEvent,
  describeError: (_subtype, text) => describeCodexError(text),
  notFoundMessage: "Codex CLI was not found. Install it with `npm install -g @openai/codex`, run `codex login` once, then try again."
};

/** Gemini CLI tools the assistant must never use: files, shell, web, memory. */
export const geminiCliExcludedTools = [
  "run_shell_command",
  "write_file",
  "replace",
  "edit",
  "read_file",
  "read_many_files",
  "list_directory",
  "glob",
  "search_file_content",
  "grep_search",
  "web_fetch",
  "google_web_search",
  "save_memory",
  "write_todos"
];

export function buildGeminiCliSettings(server: { command: string; args: string[]; env: Record<string, string> }) {
  return {
    mcpServers: {
      [claudeMcpServerName]: { ...server, trust: true, timeout: 600_000 }
    },
    tools: { exclude: geminiCliExcludedTools }
  };
}

export function buildGeminiCliArgs(): string[] {
  return [
    // The prompt arrives on stdin; -p switches to headless mode and is appended to it.
    "-p", "Carry out the user request above.",
    "--output-format", "stream-json",
    // Projects live in the user's own folders; headless runs must not stop to ask about trust.
    "--skip-trust",
    "--allowed-mcp-server-names", claudeMcpServerName,
    // Only the trusted editor server runs without asking; anything that would
    // need approval is refused in headless mode.
    "--approval-mode", "default"
  ];
}

type GeminiCliEvent = {
  type?: string;
  session_id?: string;
  role?: string;
  content?: string;
  delta?: boolean;
  tool_name?: string;
  tool_id?: string;
  parameters?: Record<string, unknown>;
  status?: string;
  output?: unknown;
  error?: { message?: string } | string;
  message?: string;
  severity?: string;
};

/** Fold one `gemini --output-format stream-json` event into the turn state. */
export function applyGeminiCliEvent(state: ClaudeStreamState, raw: unknown): TurnStatus {
  const event = raw as GeminiCliEvent;
  switch (event.type) {
    case "init":
      if (event.session_id) state.sessionId = event.session_id;
      return { status: "thinking", message: null };
    case "message":
      if (event.role === "assistant" && typeof event.content === "string") {
        state.finalText = event.delta ? `${state.finalText ?? ""}${event.content}` : event.content;
      }
      return null;
    case "tool_use":
      if (!event.tool_name) return null;
      if (event.tool_id) state.toolNames.set(event.tool_id, event.tool_name);
      // A new tool call starts a new answer; keep only the text after it.
      state.finalText = null;
      return describeToolUse(event.tool_name, event.parameters ?? {});
    case "tool_result": {
      const toolName = event.tool_id ? state.toolNames.get(event.tool_id) : undefined;
      if (!toolName || event.status === "error") return { status: "thinking", message: null };
      const tool = bareToolName(toolName);
      const payload = parseToolResult(event.output);
      if (tool === "apply_edit_plan" && payload && !("error" in payload)) {
        state.edits.push({
          editId: typeof payload.editId === "string" ? payload.editId : null,
          summary: typeof payload.summary === "string" ? payload.summary : "Applied an edit"
        });
      } else if (tool === "undo_agent_edit" && payload) {
        state.edits.push({ editId: null, summary: "Undid the last AI edit" });
      }
      return { status: "thinking", message: null };
    }
    case "error":
      if (event.severity === "warning") return null;
      state.isError = true;
      state.errorMessage = describeGeminiCliError(event.message ?? errorText(event.error));
      return null;
    case "result":
      if (event.status && event.status !== "success") {
        state.isError = true;
        state.errorMessage = describeGeminiCliError(errorText(event.error));
      } else if (state.finalText !== null) {
        state.finalText = state.finalText.trim();
      } else {
        state.finalText = "";
      }
      return null;
    default:
      return null;
  }
}

export function describeGeminiCliError(text: string | null | undefined): string {
  const detail = text?.trim() ?? "";
  if (/auth|login|credential|api key|401|403|cancelled by user/i.test(detail)) {
    return "Gemini CLI is not signed in. Open a terminal, run `gemini` and sign in, then try again.";
  }
  if (/quota|rate limit|429|resource_exhausted/i.test(detail)) {
    return "Gemini CLI reached a usage limit. Wait a moment and try again.";
  }
  return detail || "Gemini CLI could not complete the request.";
}

export const geminiCliDriver: CliAgentDriver = {
  cli: "gemini",
  label: "Gemini CLI",
  // Each turn starts fresh with a recap of the chat so far.
  resumable: false,
  async prepareTurn(input) {
    await fs.mkdir(input.workDirectory, { recursive: true });
    const settingsPath = path.join(input.workDirectory, "settings.json");
    await fs.writeFile(settingsPath, JSON.stringify(buildGeminiCliSettings(input.server), null, 2));
    return {
      args: buildGeminiCliArgs(),
      // System settings override the user's: only the editor server, no file or shell tools.
      env: { GEMINI_CLI_SYSTEM_SETTINGS_PATH: settingsPath }
    };
  },
  applyEvent: applyGeminiCliEvent,
  describeError: (_subtype, text) => describeGeminiCliError(text),
  notFoundMessage: "Gemini CLI was not found. Install it with `npm install -g @google/gemini-cli`, sign in once by running `gemini`, then try again."
};

/** Whether a coding CLI has signed in on this computer (best effort). */
export async function isCliSignedIn(cli: "codex" | "gemini", homeDirectory: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const exists = (file: string) => fs.access(file).then(() => true, () => false);
  if (cli === "codex") {
    if (env.OPENAI_API_KEY || env.CODEX_API_KEY) return true;
    const codexHome = env.CODEX_HOME || path.join(homeDirectory, ".codex");
    return exists(path.join(codexHome, "auth.json"));
  }
  if (env.GEMINI_API_KEY || env.GOOGLE_API_KEY || env.GOOGLE_GENAI_USE_VERTEXAI) return true;
  return exists(path.join(homeDirectory, ".gemini", "oauth_creds.json"));
}
