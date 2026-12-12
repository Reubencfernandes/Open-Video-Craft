/**
 * In-app Claude Code assistant.
 *
 * Runs the user's own `claude` CLI headlessly for each chat message and gives
 * it exactly one capability: the bundled Open Video Craft MCP server (inspect,
 * analyze, apply edit plans, undo, export). Built-in tools are disabled, user
 * settings/hooks are ignored (`--restricted`), and other MCP servers are not
 * loaded, so Claude can edit the video but cannot run commands or touch
 * files. Edits land in the project's editor document, which the open editor
 * already watches, so the timeline updates live and every edit is undoable.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { GeminiChatMessage, GeminiChatUpdateEvent } from "../shared/types";
import { resolveProviderExecutable } from "./ai-connection";
import { hasFreshDirtySession } from "./editor-document-store";

export const claudeMcpServerName = "open-video-craft";
const toolPrefix = `mcp__${claudeMcpServerName}__`;

/** Strip the server prefix each CLI puts on MCP tool names. */
export function bareToolName(name: string): string {
  return name
    .replace(toolPrefix, "")
    .replace(`${claudeMcpServerName}__`, "")
    .replace(`${claudeMcpServerName}.`, "");
}
const requestTimeoutMs = 15 * 60_000;
const maxTranscriptMessages = 200;

export type ClaudeChatUpdateEvent = GeminiChatUpdateEvent;

/** CLI arguments for one headless turn; the prompt itself goes over stdin. */
export function buildClaudeAgentArgs(input: {
  mcpConfigPath: string;
  resumeSessionId: string | null;
}): string[] {
  return [
    "-p",
    "--output-format", "stream-json",
    "--verbose",
    // No settings files (so no user hooks), no code-running tools.
    "--restricted",
    // No built-in tools at all: no Read/Write/Edit/Bash/Web.
    "--tools", "",
    // Only the editor's MCP server, never the user's other servers.
    "--strict-mcp-config",
    "--mcp-config", input.mcpConfigPath,
    // Pre-approve the editor tools; anything else is refused without asking.
    "--allowedTools", `mcp__${claudeMcpServerName}`,
    "--permission-mode", "dontAsk",
    ...(input.resumeSessionId ? ["--resume", input.resumeSessionId] : [])
  ];
}

/** MCP config that starts the bundled server with this app's data directory. */
export function buildClaudeMcpConfig(input: {
  electronExecutable: string;
  serverEntrypoint: string;
  userDataPath: string;
}) {
  return {
    mcpServers: {
      [claudeMcpServerName]: {
        type: "stdio",
        command: input.electronExecutable,
        args: [input.serverEntrypoint, "--user-data", input.userDataPath],
        env: { ELECTRON_RUN_AS_NODE: "1" }
      }
    }
  };
}

/**
 * The message Claude receives. The first turn explains the job; every turn
 * names the project so tools never act on a different one.
 */
export function buildClaudeAgentPrompt(input: {
  projectId: string;
  projectName: string;
  message: string;
  firstTurn: boolean;
  /** Text of an earlier chat the user reopened, oldest first. */
  recap?: string | null;
}): string {
  const recap = input.firstTurn && input.recap
    ? `Earlier in this chat (for context; it may already be applied):\n${input.recap}\n\n`
    : "";
  const context = input.firstTurn
    ? [
        "You are the editing assistant built into Open Video Craft, a screen-recording video editor.",
        "The user is watching the editor while you work: every edit you apply appears on their timeline immediately and can be undone.",
        `The open project is "${input.projectName}" (projectId "${input.projectId}"). Pass this projectId to every tool.`,
        "How to work:",
        "- Call inspect_project first to read the current timeline and revision. Inspect again before each later edit: the user may have changed things by hand.",
        "- For content-aware requests (silences, filler words, \"important moments\"), run start_analysis and poll get_analysis, then edit with the analysis fingerprint.",
        "- Do exactly what the user asked, as one apply_edit_plan when possible. Do not add zooms, speed changes, captions, transitions or other cleanup they did not ask for.",
        "- If the request is ambiguous or would remove a lot of footage, ask one short question instead of editing.",
        "- Only export when the user asks for an export.",
        "- When you finish, reply in one to three short sentences that say what changed and where (timestamps). Do not paste JSON.",
        ""
      ].join("\n")
    : `(Project "${input.projectName}", projectId "${input.projectId}". Re-inspect before editing.)\n`;
  return `${context}${recap}User request: ${input.message}`;
}

/** A compact transcript of earlier turns, newest kept when it is long. */
export function buildChatRecap(messages: GeminiChatMessage[], maxChars = 6000): string | null {
  const lines = messages.map((message) =>
    `${message.role === "user" ? "User" : "You"}: ${message.text.replace(/\s+/g, " ").trim()}${message.editSummary ? ` [applied: ${message.editSummary}]` : ""}`
  );
  let recap = "";
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const next = `${lines[index]}\n${recap}`;
    if (next.length > maxChars) break;
    recap = next;
  }
  return recap.trim() || null;
}

export type ClaudeStreamState = {
  sessionId: string | null;
  finalText: string | null;
  isError: boolean;
  errorMessage: string | null;
  edits: Array<{ editId: string | null; summary: string }>;
  toolNames: Map<string, string>;
};

export function createClaudeStreamState(): ClaudeStreamState {
  return { sessionId: null, finalText: null, isError: false, errorMessage: null, edits: [], toolNames: new Map() };
}

type StreamContent = {
  type?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  text?: string;
  tool_use_id?: string;
  is_error?: boolean;
  content?: unknown;
};

type StreamEvent = {
  type?: string;
  subtype?: string;
  session_id?: string;
  is_error?: boolean;
  result?: string;
  message?: { content?: StreamContent[] | string };
  mcp_servers?: Array<{ name?: string; status?: string }>;
};

/**
 * Fold one stream-json event into the turn state and return the progress
 * status to show, if any. Pure, so the protocol handling is unit-tested.
 */
export function applyClaudeStreamEvent(
  state: ClaudeStreamState,
  event: StreamEvent
): { status: ClaudeChatUpdateEvent["status"]; message: string | null } | null {
  if (event.session_id) state.sessionId = event.session_id;

  if (event.type === "system" && event.subtype === "init") {
    const server = event.mcp_servers?.find((entry) => entry.name === claudeMcpServerName);
    if (server && server.status !== "connected") {
      state.isError = true;
      state.errorMessage = "The Open Video Craft editing tools could not start for Claude Code.";
    }
    return { status: "thinking", message: null };
  }

  if (event.type === "assistant" && Array.isArray(event.message?.content)) {
    let status: { status: ClaudeChatUpdateEvent["status"]; message: string | null } | null = null;
    for (const block of event.message.content) {
      if (block.type !== "tool_use" || !block.name) continue;
      if (block.id) state.toolNames.set(block.id, block.name);
      status = describeToolUse(block.name, block.input ?? {});
    }
    return status;
  }

  if (event.type === "user" && Array.isArray(event.message?.content)) {
    for (const block of event.message.content) {
      if (block.type !== "tool_result" || !block.tool_use_id || block.is_error) continue;
      const toolName = state.toolNames.get(block.tool_use_id);
      const tool = toolName ? bareToolName(toolName) : undefined;
      const payload = parseToolResult(block.content);
      if (tool === "apply_edit_plan" && payload) {
        state.edits.push({
          editId: typeof payload.editId === "string" ? payload.editId : null,
          summary: typeof payload.summary === "string" ? payload.summary : "Applied an edit"
        });
      } else if (tool === "undo_agent_edit" && payload) {
        state.edits.push({ editId: null, summary: "Undid the last AI edit" });
      }
    }
    return { status: "thinking", message: null };
  }

  if (event.type === "result") {
    state.finalText = typeof event.result === "string" ? event.result.trim() : null;
    if (event.is_error || (event.subtype && event.subtype !== "success")) {
      state.isError = true;
      state.errorMessage = describeResultError(event.subtype, state.finalText);
    }
    return null;
  }

  return null;
}

export function describeToolUse(
  name: string,
  input: Record<string, unknown>
): { status: ClaudeChatUpdateEvent["status"]; message: string | null } {
  switch (bareToolName(name)) {
    case "list_projects":
    case "inspect_project":
      return { status: "inspecting", message: null };
    case "get_transcript":
      return { status: "inspecting", message: "Reading the transcript…" };
    case "get_pointer_events":
      return { status: "inspecting", message: "Reading the recorded clicks…" };
    case "start_analysis":
    case "get_analysis":
      return { status: "analyzing", message: "Analyzing the recording…" };
    case "apply_edit_plan":
      return {
        status: "applying-edit",
        message: typeof input.summary === "string" ? `Applying: ${input.summary}` : null
      };
    case "undo_agent_edit":
      return { status: "applying-edit", message: "Undoing the last AI edit…" };
    case "export_project":
      return { status: "applying-edit", message: "Exporting the video…" };
    default:
      return { status: "thinking", message: null };
  }
}

export function parseToolResult(content: unknown): Record<string, unknown> | null {
  const text = typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part) => (part && typeof part === "object" && "text" in part ? String(part.text) : "")).join("")
      : "";
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function describeResultError(subtype: string | undefined, text: string | null): string {
  const detail = text ?? "";
  if (/not logged in|please run \/login|invalid api key|authentication|oauth/i.test(detail)) {
    return "Claude Code is not signed in. Open a terminal, run `claude`, sign in, then try again.";
  }
  if (/usage limit|rate limit|overloaded/i.test(detail)) {
    return "Claude is busy or your usage limit was reached. Wait a moment and try again.";
  }
  if (subtype === "error_max_turns") {
    return "Claude ran out of steps before finishing. Try a more specific request.";
  }
  return detail || "Claude Code could not complete the request.";
}

type ClaudeSession = {
  messages: GeminiChatMessage[];
  claudeSessionId: string | null;
  /** Earlier turns of a reopened chat, sent with the next first turn. */
  recap: string | null;
  child: ChildProcess | null;
  cancelled: boolean;
};

/** The editor MCP server, as each CLI should start it. */
export type McpServerSpec = { command: string; args: string[]; env: Record<string, string> };

/**
 * How to drive one coding CLI headlessly: its arguments for a turn and how
 * to read its event stream. Claude Code, Codex and Gemini CLI each have one.
 */
export interface CliAgentDriver {
  /** Executable name looked up on PATH. */
  cli: "claude" | "codex" | "gemini";
  label: string;
  /** Whether turns continue the CLI's own session (otherwise a recap is sent). */
  resumable: boolean;
  prepareTurn(input: {
    workDirectory: string;
    server: McpServerSpec;
    resumeSessionId: string | null;
  }): Promise<{ args: string[]; env?: Record<string, string> }>;
  applyEvent(state: ClaudeStreamState, event: unknown): { status: ClaudeChatUpdateEvent["status"]; message: string | null } | null;
  describeError(subtype: string | undefined, text: string | null): string;
  notFoundMessage: string;
}

export const claudeCliDriver: CliAgentDriver = {
  cli: "claude",
  label: "Claude Code",
  resumable: true,
  async prepareTurn(input) {
    await fs.mkdir(input.workDirectory, { recursive: true });
    const mcpConfigPath = path.join(input.workDirectory, "mcp.json");
    await fs.writeFile(mcpConfigPath, JSON.stringify({
      mcpServers: { [claudeMcpServerName]: { type: "stdio", ...input.server } }
    }, null, 2));
    return { args: buildClaudeAgentArgs({ mcpConfigPath, resumeSessionId: input.resumeSessionId }) };
  },
  applyEvent: (state, event) => applyClaudeStreamEvent(state, event as StreamEvent),
  describeError: describeResultError,
  notFoundMessage: "Claude Code was not found. Install it from claude.com/claude-code, sign in once in a terminal, then try again."
};

/**
 * Runs a coding CLI (Claude Code by default) headlessly for each chat
 * message, with the editor MCP server as its only tool source.
 */
export class ClaudeCodeAgentManager {
  private readonly sessions = new Map<string, ClaudeSession>();
  private readonly driver: CliAgentDriver;

  constructor(private readonly input: {
    userDataPath: string;
    electronExecutable: string;
    serverEntrypoint: string;
    resolveProject: (projectId: string) => { rootPath: string; name: string } | null;
    onUpdate: (event: ClaudeChatUpdateEvent) => void;
    /** Ask the open editor window to flush unsaved changes to disk. */
    requestEditorFlush: () => void;
    driver?: CliAgentDriver;
  }) {
    this.driver = input.driver ?? claudeCliDriver;
  }

  getHistory(projectId: string): GeminiChatMessage[] {
    return this.sessions.get(projectId)?.messages ?? [];
  }

  reset(projectId: string): void {
    this.cancel(projectId);
    this.sessions.delete(projectId);
  }

  /** Continue an earlier chat; the CLI starts fresh with a recap of it. */
  restore(projectId: string, messages: GeminiChatMessage[]): GeminiChatMessage[] {
    this.reset(projectId);
    const session = this.getSession(projectId);
    session.messages = messages.slice(-maxTranscriptMessages);
    session.recap = buildChatRecap(session.messages);
    return session.messages;
  }

  cancel(projectId: string): boolean {
    const session = this.sessions.get(projectId);
    if (!session?.child) return false;
    session.cancelled = true;
    killProcessTree(session.child);
    return true;
  }

  /** Stop every running CLI process, e.g. when the app quits. */
  cancelAll(): void {
    for (const projectId of this.sessions.keys()) this.cancel(projectId);
  }

  async send(request: { projectId: string; message: string }): Promise<GeminiChatMessage[]> {
    const label = this.driver.label;
    const project = this.input.resolveProject(request.projectId);
    if (!project) throw new Error(`Open the project in the editor before asking ${label} to edit it.`);
    const session = this.getSession(request.projectId);
    if (session.child) throw new Error(`${label} is still working on the previous message.`);

    const update = (status: ClaudeChatUpdateEvent["status"], message: string | null = null) =>
      this.input.onUpdate({ projectId: request.projectId, status, message });

    const userMessage: GeminiChatMessage = {
      id: randomUUID(), role: "user", text: request.message, createdAt: Date.now(),
      editSummary: null, editId: null
    };
    const earlier = session.messages.slice();
    session.messages.push(userMessage);
    trimTranscript(session);
    session.cancelled = false;

    try {
      update("thinking", `Starting ${label}…`);
      const executable = await resolveProviderExecutable(this.driver.cli);
      if (!executable) throw new Error(this.driver.notFoundMessage);
      await this.flushEditorIfDirty(project.rootPath);
      const resumeSessionId = this.driver.resumable ? session.claudeSessionId : null;
      const firstTurn = resumeSessionId === null;
      const recap = this.driver.resumable ? session.recap : buildChatRecap(earlier);
      const prompt = buildClaudeAgentPrompt({
        projectId: request.projectId,
        projectName: project.name,
        message: request.message,
        firstTurn,
        recap
      });
      const turn = await this.driver.prepareTurn({
        workDirectory: path.join(this.input.userDataPath, `${this.driver.cli}-agent`),
        server: {
          command: this.input.electronExecutable,
          args: [this.input.serverEntrypoint, "--user-data", this.input.userDataPath],
          env: { ELECTRON_RUN_AS_NODE: "1" }
        },
        resumeSessionId
      });
      const state = await this.runTurn({
        session,
        executable,
        cwd: project.rootPath,
        args: turn.args,
        env: turn.env,
        prompt,
        update
      });
      if (state.sessionId) {
        session.claudeSessionId = state.sessionId;
        session.recap = null;
      }
      if (session.cancelled) throw new Error("The request was stopped.");
      if (state.isError) throw new Error(state.errorMessage ?? `${label} could not complete the request.`);

      const lastEdit = [...state.edits].reverse().find((edit) => edit.editId) ?? null;
      session.messages.push({
        id: randomUUID(),
        role: "assistant",
        text: state.finalText || (state.edits.length > 0 ? "Done." : "I didn't change anything."),
        createdAt: Date.now(),
        editSummary: state.edits.length > 0 ? state.edits.map((edit) => edit.summary).join(" · ") : null,
        editId: lastEdit?.editId ?? null
      });
      trimTranscript(session);
      update("done");
      return session.messages;
    } catch (error) {
      // Keep the transcript honest: drop the user turn the CLI never answered.
      session.messages = session.messages.filter((message) => message !== userMessage);
      update("error", error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      session.child = null;
    }
  }

  private runTurn(input: {
    session: ClaudeSession;
    executable: string;
    cwd: string;
    args: string[];
    env?: Record<string, string>;
    prompt: string;
    update: (status: ClaudeChatUpdateEvent["status"], message?: string | null) => void;
  }): Promise<ClaudeStreamState> {
    const driver = this.driver;
    return new Promise((resolve, reject) => {
      const state = createClaudeStreamState();
      const useShell = process.platform === "win32" && /\.(cmd|bat)$/i.test(input.executable);
      const env: NodeJS.ProcessEnv = { ...process.env, ...input.env };
      // The app may itself run with this set (MCP mode); the CLI must not inherit it.
      delete env.ELECTRON_RUN_AS_NODE;
      const child = useShell
        ? spawn(quoteWindowsArg(input.executable), input.args.map(quoteWindowsArg), {
            cwd: input.cwd, env, windowsHide: true, shell: true
          })
        : spawn(input.executable, input.args, { cwd: input.cwd, env, windowsHide: true });
      input.session.child = child;

      let buffered = "";
      let stderr = "";
      let plainOutput = "";
      const timer = setTimeout(() => {
        input.session.cancelled = true;
        killProcessTree(child);
      }, requestTimeoutMs);

      child.stdout?.on("data", (chunk: Buffer) => {
        buffered += chunk.toString("utf8");
        let newline = buffered.indexOf("\n");
        while (newline >= 0) {
          const line = buffered.slice(0, newline).trim();
          buffered = buffered.slice(newline + 1);
          newline = buffered.indexOf("\n");
          if (!line) continue;
          try {
            const status = driver.applyEvent(state, JSON.parse(line) as unknown);
            if (status) input.update(status.status, status.message);
          } catch {
            // Keep non-JSON output in case the CLI printed a plain answer.
            plainOutput = (plainOutput + line + "\n").slice(-4000);
          }
        }
      });
      child.stderr?.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-4000); });
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(new Error(`Could not start ${driver.label}: ${error.message}`));
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (input.session.cancelled) {
          resolve(state);
          return;
        }
        if (state.finalText === null && !state.isError) {
          if (code === 0 && plainOutput.trim()) {
            state.finalText = plainOutput.trim();
          } else {
            state.isError = true;
            state.errorMessage ??= driver.describeError(undefined, stderr.trim() || plainOutput.trim() || `${driver.label} exited with code ${code ?? "unknown"}.`);
          }
        }
        resolve(state);
      });
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(input.prompt, "utf8");
    });
  }

  private async flushEditorIfDirty(rootPath: string): Promise<void> {
    // The CLI reads the saved document; flush the editor's autosave first so
    // it edits what the user currently sees.
    if (!(await hasFreshDirtySession(rootPath))) return;
    this.input.requestEditorFlush();
    const deadline = Date.now() + 5000;
    while (await hasFreshDirtySession(rootPath)) {
      if (Date.now() >= deadline) throw new Error("The project still has unsaved changes. Wait for autosave, then retry.");
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }

  private getSession(projectId: string): ClaudeSession {
    let session = this.sessions.get(projectId);
    if (!session) {
      session = { messages: [], claudeSessionId: null, recap: null, child: null, cancelled: false };
      this.sessions.set(projectId, session);
    }
    return session;
  }
}

/** Same manager for every coding CLI; the driver picks which one. */
export const CliAgentManager = ClaudeCodeAgentManager;

function trimTranscript(session: ClaudeSession) {
  if (session.messages.length > maxTranscriptMessages) {
    session.messages = session.messages.slice(-maxTranscriptMessages);
  }
}

/** Quote one argument for cmd.exe; arguments here are fixed flags and paths. */
export function quoteWindowsArg(value: string): string {
  if (value === "") return '""';
  return /[\s"&|<>^()%!]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

function killProcessTree(child: ChildProcess) {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === "win32") {
    // Also stops the MCP server Claude started.
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }).on("error", () => child.kill());
    return;
  }
  child.kill("SIGTERM");
}
