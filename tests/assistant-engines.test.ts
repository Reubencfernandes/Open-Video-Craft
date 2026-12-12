import { describe, expect, it, vi } from "vitest";
import { buildChatRecap, buildClaudeAgentPrompt, createClaudeStreamState } from "../src/main/claude-code-agent";
import {
  applyCodexEvent,
  applyGeminiCliEvent,
  buildCodexArgs,
  buildGeminiCliArgs,
  buildGeminiCliSettings,
  geminiCliExcludedTools
} from "../src/main/cli-agent-drivers";
import { ModelAgentManager, pickOllamaModel, pickOpenAiModel } from "../src/main/model-agent";

const server = {
  command: "C:\\Program Files\\Open Video Craft\\app.exe",
  args: ["C:\\app\\mcp\\server.js", "--user-data", "C:\\Users\\me\\AppData\\Roaming\\ovc"],
  env: { ELECTRON_RUN_AS_NODE: "1" }
};

describe("Codex CLI driver", () => {
  it("runs headless, read-only, with only the editor MCP server", () => {
    const args = buildCodexArgs({ server, resumeSessionId: null });
    expect(args.slice(0, 2)).toEqual(["exec", "--json"]);
    expect(args).toContain("--ignore-user-config");
    expect(args).toContain('sandbox_mode="read-only"');
    expect(args).toContain('approval_policy="never"');
    expect(args).toContain(`mcp_servers.open-video-craft.command=${JSON.stringify(server.command)}`);
    expect(args).toContain('mcp_servers.open-video-craft.env={ELECTRON_RUN_AS_NODE="1"}');
    // The prompt is read from stdin, never put on the command line.
    expect(args.at(-1)).toBe("-");
  });

  it("resumes the same Codex thread on later turns", () => {
    const args = buildCodexArgs({ server, resumeSessionId: "thread-123" });
    expect(args.slice(0, 2)).toEqual(["exec", "resume"]);
    expect(args.slice(-2)).toEqual(["thread-123", "-"]);
  });

  it("reads the thread id, tool progress, applied edits and the final reply", () => {
    const state = createClaudeStreamState();
    applyCodexEvent(state, { type: "thread.started", thread_id: "thread-9" });
    expect(applyCodexEvent(state, {
      type: "item.started",
      item: { type: "mcp_tool_call", server: "open-video-craft", tool: "apply_edit_plan", arguments: { summary: "Zoom into 3 key moments" } }
    })).toEqual({ status: "applying-edit", message: "Applying: Zoom into 3 key moments" });
    applyCodexEvent(state, {
      type: "item.completed",
      item: {
        type: "mcp_tool_call",
        tool: "apply_edit_plan",
        arguments: { summary: "Zoom into 3 key moments" },
        status: "completed",
        result: { content: [{ type: "text", text: JSON.stringify({ editId: "edit-1" }) }] }
      }
    });
    applyCodexEvent(state, { type: "item.completed", item: { type: "agent_message", text: "Added three zooms." } });
    expect(state.sessionId).toBe("thread-9");
    expect(state.edits).toEqual([{ editId: "edit-1", summary: "Zoom into 3 key moments" }]);
    expect(state.finalText).toBe("Added three zooms.");
    expect(state.isError).toBe(false);
  });

  it("turns a failed turn into a sign-in hint", () => {
    const state = createClaudeStreamState();
    applyCodexEvent(state, { type: "turn.failed", error: { message: "401 Unauthorized" } });
    expect(state.isError).toBe(true);
    expect(state.errorMessage).toContain("codex login");
  });
});

describe("Gemini CLI driver", () => {
  it("trusts only the editor server and turns off file, shell and web tools", () => {
    const settings = buildGeminiCliSettings(server);
    expect(settings.mcpServers["open-video-craft"]).toMatchObject({ command: server.command, trust: true });
    expect(settings.tools.exclude).toEqual(geminiCliExcludedTools);
    for (const tool of ["run_shell_command", "write_file", "read_file", "web_fetch"]) {
      expect(settings.tools.exclude).toContain(tool);
    }
    const args = buildGeminiCliArgs();
    expect(args).toContain("stream-json");
    expect(args).toContain("--allowed-mcp-server-names");
    expect(args).not.toContain("--yolo");
  });

  it("collects the answer after the last tool call and records edits", () => {
    const state = createClaudeStreamState();
    applyGeminiCliEvent(state, { type: "init", session_id: "s-1" });
    applyGeminiCliEvent(state, { type: "message", role: "assistant", content: "Let me look.", delta: true });
    applyGeminiCliEvent(state, { type: "tool_use", tool_name: "apply_edit_plan", tool_id: "t1", parameters: { summary: "Cut pauses" } });
    applyGeminiCliEvent(state, { type: "tool_result", tool_id: "t1", status: "success", output: JSON.stringify({ editId: "e-2", summary: "Cut pauses" }) });
    applyGeminiCliEvent(state, { type: "message", role: "assistant", content: "Cut 2 ", delta: true });
    applyGeminiCliEvent(state, { type: "message", role: "assistant", content: "pauses.", delta: true });
    applyGeminiCliEvent(state, { type: "result", status: "success" });
    expect(state.finalText).toBe("Cut 2 pauses.");
    expect(state.edits).toEqual([{ editId: "e-2", summary: "Cut pauses" }]);
  });
});

describe("chat recap for reopened chats", () => {
  it("includes earlier turns in the first prompt", () => {
    const recap = buildChatRecap([
      { id: "1", role: "user", text: "Add subtitles", editSummary: null, editId: null },
      { id: "2", role: "assistant", text: "Added 18 lines.", editSummary: "Add subtitles", editId: "e" }
    ]);
    expect(recap).toContain("User: Add subtitles");
    expect(recap).toContain("You: Added 18 lines. [applied: Add subtitles]");
    const prompt = buildClaudeAgentPrompt({ projectId: "p", projectName: "Demo", message: "Now translate them", firstTurn: true, recap });
    expect(prompt).toContain("Earlier in this chat");
    expect(prompt.indexOf("Earlier in this chat")).toBeLessThan(prompt.indexOf("User request: Now translate them"));
  });
});

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("model engines", () => {
  it("picks the newest GPT chat model the key can use", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ data: [{ id: "gpt-4o" }, { id: "gpt-5" }, { id: "gpt-5-audio" }] }));
    await expect(pickOpenAiModel(fetchImpl as unknown as typeof fetch, "key", new AbortController().signal)).resolves.toBe("gpt-5");
  });

  it("picks the first local Ollama model that supports tools", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/tags")) return jsonResponse({ models: [{ name: "llava:7b" }, { name: "qwen3:8b" }] });
      const model = JSON.parse(String(init?.body)).model as string;
      return jsonResponse({ capabilities: model === "qwen3:8b" ? ["completion", "tools"] : ["completion", "vision"] });
    });
    await expect(pickOllamaModel(fetchImpl as unknown as typeof fetch, new AbortController().signal)).resolves.toBe("qwen3:8b");
  });

  it("explains when Ollama isn't running", async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError("fetch failed"); });
    await expect(pickOllamaModel(fetchImpl as unknown as typeof fetch, new AbortController().signal))
      .rejects.toThrow(/Ollama isn't running/);
  });

  it("answers a chat turn with GPT and keeps the transcript", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(url);
      if (url.endsWith("/models")) return jsonResponse({ data: [{ id: "gpt-5.1" }] });
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe("gpt-5.1");
      expect(body.tools.map((tool: { function: { name: string } }) => tool.function.name))
        .toEqual(["inspect_project", "run_analysis", "apply_edit_plan", "get_transcript", "get_pointer_events", "undo_last_edit"]);
      expect(init?.headers).toMatchObject({ Authorization: "Bearer sk-test" });
      return jsonResponse({ choices: [{ message: { content: "Which part should I speed up?" } }] });
    });
    const updates: string[] = [];
    const manager = new ModelAgentManager({
      provider: "openai",
      userDataPath: "C:\\nowhere",
      getApiKey: async () => "sk-test",
      onUpdate: (event) => updates.push(event.status),
      requestEditorFlush: () => undefined,
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    const messages = await manager.send({ projectId: "p1", message: "Speed it up" });
    expect(messages.map((message) => [message.role, message.text])).toEqual([
      ["user", "Speed it up"],
      ["assistant", "Which part should I speed up?"]
    ]);
    expect(calls[0]).toBe("https://api.openai.com/v1/models");
    expect(updates.at(-1)).toBe("done");
  });

  it("picks the model again for a new key or after a failed request", async () => {
    let key = "sk-one";
    let models = [{ id: "gpt-5.2" }];
    const used: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/models")) return jsonResponse({ data: models });
      const model = JSON.parse(String(init?.body)).model as string;
      used.push(model);
      if (!models.some((item) => item.id === model)) return jsonResponse({ error: { message: "model_not_found" } }, 404);
      return jsonResponse({ choices: [{ message: { content: "Done." } }] });
    });
    const manager = new ModelAgentManager({
      provider: "openai",
      userDataPath: "C:\\nowhere",
      getApiKey: async () => key,
      onUpdate: () => undefined,
      requestEditorFlush: () => undefined,
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    await manager.send({ projectId: "p1", message: "Hi" });
    key = "sk-two";
    models = [{ id: "gpt-4.1" }];
    await manager.send({ projectId: "p1", message: "Hi again" });
    models = [{ id: "gpt-5" }];
    await expect(manager.send({ projectId: "p1", message: "And again" })).rejects.toThrow();
    await manager.send({ projectId: "p1", message: "Once more" });
    expect(used).toEqual(["gpt-5.2", "gpt-4.1", "gpt-4.1", "gpt-5"]);
  });

  it("refuses GPT without a saved key", async () => {
    const manager = new ModelAgentManager({
      provider: "openai",
      userDataPath: "C:\\nowhere",
      getApiKey: async () => null,
      onUpdate: () => undefined,
      requestEditorFlush: () => undefined,
      fetchImpl: vi.fn() as unknown as typeof fetch
    });
    await expect(manager.send({ projectId: "p1", message: "Hi" })).rejects.toThrow(/No OpenAI API key/);
  });
});
