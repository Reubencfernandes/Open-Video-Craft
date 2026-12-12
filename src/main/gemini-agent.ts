/**
 * Built-in Gemini editing agent.
 *
 * Runs a function-calling loop against the Gemini API from the main process,
 * exposing the same edit machinery the MCP server offers external CLIs:
 * inspect_project, run_analysis (local Whisper/silence/thumbnails),
 * apply_edit_plan (validated by the shared Zod operation schema, applied via
 * applyAgentEdit with revision checks + .ovc/history checkpoints), and
 * undo_last_edit. The running editor picks up applied edits through the
 * existing editor.json fs.watch → editor:project-state-changed path, so the
 * renderer refreshes and the "Undo AI edit" card works unchanged.
 *
 * The built-in chat automatically includes the primary video track through
 * the Gemini Files API so the model can see and hear the footage it is asked
 * to edit. Sessions reuse the uploaded file instead of uploading per message.
 */
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { resolveContainedProjectPath } from "./project-containment";
import { resolveCatalogProject } from "../mcp/project-catalog";
import { EditorToolRunner, editorAgentInstructions, editorToolDeclarations } from "./editor-agent-tools";
import type {
  GeminiChatMessage,
  GeminiChatSendRequest,
  GeminiChatUpdateEvent
} from "../shared/types";

const geminiModel = "gemini-3.5-flash";
const geminiBase = "https://generativelanguage.googleapis.com";
const maxToolTurns = 8;
const maxHistoryContents = 40;

const systemInstruction = editorAgentInstructions;

interface GeminiFunctionCall {
  id?: string;
  name: string;
  args?: Record<string, unknown>;
}

interface GeminiFunctionResponse {
  id?: string;
  name: string;
  response: Record<string, unknown>;
}

interface GeminiPart {
  text?: string;
  /** Opaque Gemini 3 reasoning state that must be replayed with the model turn. */
  thoughtSignature?: string;
  functionCall?: GeminiFunctionCall;
  functionResponse?: GeminiFunctionResponse;
  fileData?: { fileUri: string; mimeType: string };
}

interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

interface AgentSession {
  history: GeminiContent[];
  messages: GeminiChatMessage[];
  videoFile: { uri: string; mimeType: string; trackPath: string } | null;
  abort: AbortController | null;
  lastEdit: { editId: string; revision: number; summary: string } | null;
  lastMutation: { sequence: number; recoveryText: string } | null;
}

const toolDeclarations = editorToolDeclarations;

export class GeminiAgentManager {
  private readonly sessions = new Map<string, AgentSession>();
  private readonly tools: EditorToolRunner;

  constructor(
    private readonly input: {
      userDataPath: string;
      getApiKey: () => Promise<string | null>;
      onUpdate: (event: GeminiChatUpdateEvent) => void;
      /** Ask the open editor window to flush unsaved changes to disk. */
      requestEditorFlush: () => void;
    }
  ) {
    this.tools = new EditorToolRunner(input);
  }

  getHistory(projectId: string): GeminiChatMessage[] {
    return this.sessions.get(projectId)?.messages ?? [];
  }

  reset(projectId: string): void {
    this.sessions.get(projectId)?.abort?.abort();
    this.sessions.delete(projectId);
  }

  /** Continue an earlier chat: Gemini sees its text turns again. */
  restore(projectId: string, messages: GeminiChatMessage[]): GeminiChatMessage[] {
    this.reset(projectId);
    const session = this.getSession(projectId);
    session.messages = messages.slice(-maxHistoryContents);
    session.history = session.messages.map((message) => ({
      role: message.role === "user" ? "user" : "model",
      parts: [{ text: message.text }]
    }));
    return session.messages;
  }

  cancel(projectId: string): boolean {
    const session = this.sessions.get(projectId);
    if (!session?.abort) return false;
    session.abort.abort();
    return true;
  }

  async send(request: GeminiChatSendRequest): Promise<GeminiChatMessage[]> {
    const apiKey = await this.input.getApiKey();
    if (!apiKey) {
      throw new Error("No Gemini API key is saved. Add one in the AI settings.");
    }

    const session = this.getSession(request.projectId);
    if (session.abort) {
      throw new Error("The assistant is still working on the previous message.");
    }

    const control = new AbortController();
    session.abort = control;
    const mutationSequenceAtStart = session.lastMutation?.sequence ?? 0;
    let activeUserContent: GeminiContent | null = null;

    const update = (status: GeminiChatUpdateEvent["status"], message: string | null = null) =>
      this.input.onUpdate({ projectId: request.projectId, status, message });

    try {
      const userParts: GeminiPart[] = [];
      if (request.includeVideo) {
        const video = await this.ensureVideoUploaded(request.projectId, apiKey, control.signal, update);
        if (video && !session.history.some((content) => content.parts.some((part) => part.fileData))) {
          userParts.push({ fileData: { fileUri: video.uri, mimeType: video.mimeType } });
        }
      }
      userParts.push({ text: request.message });

      activeUserContent = { role: "user", parts: userParts };
      session.history.push(activeUserContent);
      trimHistory(session);
      session.messages.push({
        id: randomUUID(),
        role: "user",
        text: request.message,
        createdAt: Date.now(),
        editSummary: null,
        editId: null
      });

      update("thinking");
      const { text, editSummary, editId } = await this.runLoop(
        request.projectId, session, apiKey, control.signal, request.includeVideo, update
      );

      session.messages.push({
        id: randomUUID(),
        role: "assistant",
        text,
        createdAt: Date.now(),
        editSummary,
        editId
      });
      update("done");
      return session.messages;
    } catch (error) {
      recoverHistoryAfterFailure(session, activeUserContent, mutationSequenceAtStart);
      update("error", error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      session.abort = null;
    }
  }

  private getSession(projectId: string): AgentSession {
    let session = this.sessions.get(projectId);
    if (!session) {
      session = {
        history: [],
        messages: [],
        videoFile: null,
        abort: null,
        lastEdit: null,
        lastMutation: null
      };
      this.sessions.set(projectId, session);
    }
    return session;
  }

  private async runLoop(
    projectId: string,
    session: AgentSession,
    apiKey: string,
    signal: AbortSignal,
    includeVideo: boolean,
    update: (status: GeminiChatUpdateEvent["status"], message?: string | null) => void
  ): Promise<{ text: string; editSummary: string | null; editId: string | null }> {
    let editSummary: string | null = null;
    let editId: string | null = null;

    for (let turn = 0; turn < maxToolTurns; turn += 1) {
      const parts = await this.generate(session, apiKey, signal, includeVideo);
      const functionCalls = parts.filter((part) => part.functionCall);
      const text = parts
        .map((part) => part.text ?? "")
        .join("")
        .trim();

      session.history.push({ role: "model", parts });
      trimHistory(session);

      if (functionCalls.length === 0) {
        return { text: text || "Done.", editSummary, editId };
      }

      const responses: GeminiPart[] = [];
      for (const part of functionCalls) {
        const call = part.functionCall as GeminiFunctionCall;
        const outcome = await this.executeTool(projectId, session, call, update);
        if (outcome.appliedEdit) {
          editSummary = outcome.appliedEdit.summary;
          editId = outcome.appliedEdit.editId;
        }
        responses.push({
          functionResponse: { id: call.id, name: call.name, response: outcome.response }
        });
      }
      session.history.push({ role: "user", parts: responses });
      trimHistory(session);
    }

    return {
      text: "I ran out of tool budget before finishing — please try a more specific request.",
      editSummary,
      editId
    };
  }

  private async generate(
    session: AgentSession,
    apiKey: string,
    signal: AbortSignal,
    includeVideo: boolean
  ): Promise<GeminiPart[]> {
    // Keep both the persisted session and this individual request bounded. The
    // latter is deliberate: older sessions may have been created by a version
    // that trimmed arbitrary content pairs and left a tool response orphaned.
    trimHistory(session);
    const historyWithoutFiles = includeVideo ? session.history : withoutFileData(session.history);
    const contents = getBoundedHistory(historyWithoutFiles);
    const response = await fetch(`${geminiBase}/v1beta/models/${geminiModel}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents,
        tools: [{ functionDeclarations: toolDeclarations }]
      })
    });

    if (!response.ok) {
      const detail = await response.text().then((body) => body.slice(0, 300)).catch(() => "");
      if (response.status === 401 || response.status === 403) {
        throw new Error("Gemini rejected the API key. Check it in the AI settings.");
      }
      if (response.status === 429) {
        throw new Error("Gemini rate limit reached. Wait a moment and try again.");
      }
      if ([500, 502, 503, 504].includes(response.status)) {
        throw new Error(
          "Gemini is temporarily unavailable. This is usually caused by high demand; wait a moment and try again."
        );
      }
      throw new Error(`Gemini request failed (HTTP ${response.status}). ${detail}`.trim());
    }

    const body = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: GeminiPart[] } }>;
      promptFeedback?: { blockReason?: string };
    };
    const parts = body.candidates?.[0]?.content?.parts;
    if (!parts || parts.length === 0) {
      throw new Error(
        body.promptFeedback?.blockReason
          ? `Gemini blocked the request (${body.promptFeedback.blockReason}).`
          : "Gemini returned an empty response."
      );
    }
    return parts;
  }

  private async executeTool(
    projectId: string,
    session: AgentSession,
    call: { name: string; args?: Record<string, unknown> },
    update: (status: GeminiChatUpdateEvent["status"], message?: string | null) => void
  ): Promise<{
    response: Record<string, unknown>;
    appliedEdit?: { summary: string; editId: string };
  }> {
    const outcome = await this.tools.execute(projectId, session, call, update);
    if (outcome.mutation) recordMutation(session, outcome.mutation);
    return outcome;
  }

  private async ensureVideoUploaded(
    projectId: string,
    apiKey: string,
    signal: AbortSignal,
    update: (status: GeminiChatUpdateEvent["status"], message?: string | null) => void
  ): Promise<{ uri: string; mimeType: string } | null> {
    const session = this.getSession(projectId);
    const record = await resolveCatalogProject(this.input.userDataPath, projectId);
    const track = record.project.tracks.screen ?? record.project.tracks.camera;
    if (!track?.path) {
      return null;
    }
    const absolutePath = resolveContainedProjectPath(record.rootPath, track.path);
    if (session.videoFile && session.videoFile.trackPath === absolutePath) {
      return session.videoFile;
    }

    update("uploading-video", "Uploading the video to Gemini…");
    const data = await fs.readFile(absolutePath);
    const mimeType = track.mimeType?.split(";")[0] || "video/webm";

    const startResponse = await fetch(`${geminiBase}/upload/v1beta/files`, {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": String(data.length),
        "X-Goog-Upload-Header-Content-Type": mimeType,
        "Content-Type": "application/json"
      },
      signal,
      body: JSON.stringify({ file: { display_name: `${record.project.name}.webm` } })
    });
    const uploadUrl = startResponse.headers.get("x-goog-upload-url");
    if (!startResponse.ok || !uploadUrl) {
      throw new Error(`Could not start the video upload (HTTP ${startResponse.status}).`);
    }

    const uploadResponse = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        "Content-Length": String(data.length),
        "X-Goog-Upload-Offset": "0",
        "X-Goog-Upload-Command": "upload, finalize"
      },
      signal,
      body: new Uint8Array(data)
    });
    if (!uploadResponse.ok) {
      throw new Error(`Video upload failed (HTTP ${uploadResponse.status}).`);
    }
    const uploaded = (await uploadResponse.json()) as {
      file?: { uri?: string; name?: string; state?: string };
    };
    let fileUri = uploaded.file?.uri ?? null;
    const fileName = uploaded.file?.name ?? null;
    let state = uploaded.file?.state ?? "PROCESSING";

    const deadline = Date.now() + 5 * 60_000;
    while (state === "PROCESSING" && fileName) {
      if (Date.now() > deadline) {
        throw new Error("Gemini took too long to process the uploaded video.");
      }
      await sleep(4000);
      const poll = await fetch(`${geminiBase}/v1beta/${fileName}`, {
        headers: { "x-goog-api-key": apiKey },
        signal
      });
      const info = (await poll.json()) as { uri?: string; state?: string };
      state = info.state ?? "PROCESSING";
      fileUri = info.uri ?? fileUri;
    }
    if (state !== "ACTIVE" || !fileUri) {
      throw new Error("Gemini could not process the uploaded video.");
    }

    session.videoFile = { uri: fileUri, mimeType, trackPath: absolutePath };
    return session.videoFile;
  }
}

function trimHistory(session: AgentSession): void {
  session.history = getBoundedHistory(session.history);
}

/**
 * Return a suffix made from whole top-level user turns. A turn begins with a
 * regular user message and includes every model function call, opaque thought
 * signature, matching user function response, and final model answer that
 * follows it. Cutting only at these boundaries prevents Gemini from receiving
 * a functionResponse whose functionCall was discarded.
 */
function getBoundedHistory(history: GeminiContent[]): GeminiContent[] {
  const turns = splitIntoTopLevelUserTurns(history);
  if (turns.length === 0) return [];

  let firstTurn = turns.length - 1;
  let contentCount = turns[firstTurn].length;
  while (
    firstTurn > 0 &&
    contentCount + turns[firstTurn - 1].length <= maxHistoryContents
  ) {
    firstTurn -= 1;
    contentCount += turns[firstTurn].length;
  }

  // A single active turn cannot reach the limit with maxToolTurns=8. Should
  // that invariant ever change, retaining its complete call/response chain is
  // safer than producing a smaller but invalid Gemini request.
  return turns.slice(firstTurn).flat();
}

function splitIntoTopLevelUserTurns(history: GeminiContent[]): GeminiContent[][] {
  const boundaryIndexes: number[] = [];
  for (let index = 0; index < history.length; index += 1) {
    if (!isStandardUserContent(history[index])) continue;

    // In a healthy transcript every later top-level user request follows a
    // final (non-tool-calling) model answer. Requiring that relationship also
    // repairs history left by an older arbitrary-pair trimmer: orphan tool
    // prefixes are skipped until the next trustworthy boundary.
    if (index === 0 || isFinalModelContent(history[index - 1])) {
      boundaryIndexes.push(index);
    }
  }

  return boundaryIndexes.map((start, boundaryIndex) => {
    const end = boundaryIndexes[boundaryIndex + 1] ?? history.length;
    return history.slice(start, end);
  });
}

function isStandardUserContent(content: GeminiContent | undefined): boolean {
  return Boolean(
    content?.role === "user" &&
    !content.parts.some((part) => part.functionResponse)
  );
}

function isFinalModelContent(content: GeminiContent | undefined): boolean {
  return Boolean(
    content?.role === "model" &&
    !content.parts.some((part) => part.functionCall)
  );
}

function recoverHistoryAfterFailure(
  session: AgentSession,
  activeUserContent: GeminiContent | null,
  mutationSequenceAtStart: number
): void {
  if (!activeUserContent) return;
  const turnStart = session.history.indexOf(activeUserContent);
  if (turnStart < 0) return;

  const mutation = session.lastMutation;
  if (!mutation || mutation.sequence === mutationSequenceAtStart) {
    // Nothing irreversible happened, so discard the incomplete request. This
    // avoids consecutive user messages or a dangling tool response on retry.
    session.history.splice(turnStart);
    trimHistory(session);
    return;
  }

  // The edit (or undo) is already on disk and must remain visible to Gemini so
  // retrying cannot silently perform it twice. The call and response are
  // retained, then a short synthetic completion makes the interrupted turn
  // valid for the next normal user request without exposing internal ids.
  if (!isFinalModelContent(session.history.at(-1))) {
    session.history.push({
      role: "model",
      parts: [{ text: mutation.recoveryText }]
    });
  }
  trimHistory(session);
}

function recordMutation(session: AgentSession, recoveryText: string): void {
  session.lastMutation = {
    sequence: (session.lastMutation?.sequence ?? 0) + 1,
    recoveryText
  };
}

function withoutFileData(history: GeminiContent[]): GeminiContent[] {
  return history.flatMap((content) => {
    const parts = content.parts.filter((part) => !part.fileData);
    return parts.length > 0 ? [{ ...content, parts }] : [];
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
