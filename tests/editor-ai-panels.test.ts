import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ProviderKeysView } from "../src/shared/types";
import { AiConnectionDialog } from "../src/renderer/editor/AiConnectionDialog";
import { AssistantPanel } from "../src/renderer/editor/panels/AssistantPanel";
import { AudioPanel } from "../src/renderer/editor/panels/AudioPanel";
import { MusicPanel } from "../src/renderer/editor/panels/MusicPanel";
import { latestRelease } from "../src/renderer/home/latest-release";

const providerKeys: ProviderKeysView = {
  sttProvider: "whisper-local",
  hasCohereKey: false,
  hasGeminiKey: true,
  hasOpenAiKey: false,
  cohereLanguage: "en",
  encryptionAvailable: true
};
const missingGeminiKey: ProviderKeysView = {
  ...providerKeys,
  hasGeminiKey: false
};

describe("editor AI and audio panels", () => {
  it("starts the Audio panel with Clean up audio, then Master volume, without the live meter", () => {
    const html = renderToStaticMarkup(createElement(AudioPanel, {
      masterVolume: 100,
      audioSources: [],
      audioLevels: {},
      onMasterVolumeChange: () => undefined,
      onAddBackgroundMusic: () => undefined,
      onSelectItem: () => undefined,
      onSetAudioLevel: () => undefined,
      cleanup: {
        voice: { noise: true, noiseAmount: 50, loudness: false, target: -14 },
        ducking: { enabled: false, amount: 12 },
        hasMusic: false,
        listen: { status: "idle", error: null, playing: null, onPlay: () => undefined },
        onVoiceChange: () => undefined,
        onDuckingChange: () => undefined,
        onEnhance: () => undefined
      }
    }));

    expect(html).toContain("Enhance voice");
    expect(html).toContain("Remove background noise");
    // Echo removal needs a speech model, so its switch is off and disabled.
    expect(html).toMatch(/aria-checked="false" aria-label="Reduce room echo" disabled=""/);
    expect(html).toContain("Lower music when you talk");
    expect(html).toContain("Add music to the timeline to use this");
    expect(html.indexOf("Enhance voice")).toBeLessThan(html.indexOf("Master volume"));
    expect(html).toContain("Master volume");
    expect(html).toContain("data-range-control");
    expect(html).toContain("data-range-fill");
    expect(html).toContain("data-bubble-action-button");
    expect(html).toContain("Add audio clip");
    expect(html).not.toMatch(/violet|purple/i);
    expect(html).not.toMatch(/live output|equalizer/i);
  });

  it("offers only Lyria engines and defaults to Lyria Clip", () => {
    const html = renderToStaticMarkup(createElement(MusicPanel, {
      generationState: "idle",
      progress: null,
      lastLyrics: null,
      providerKeys,
      onGenerate: () => undefined,
      onCancel: () => undefined,
      onOpenAiSettings: () => undefined
    }));

    expect(html).toContain("Lyria 3 Clip (cloud)");
    expect(html).toContain("Lyria 3 Pro (cloud)");
    expect(html).toContain("data-floating-select");
    expect(html.match(/role="option"/g)).toHaveLength(2);
    expect(html).not.toMatch(/ACE-Step|Get Python|Duration \(s\)|Seed \(blank/);
    expect(latestRelease.changes.join(" ")).not.toMatch(/ACE-Step/i);
  });

  it("keeps Gemini actions disabled while provider settings load", () => {
    const musicHtml = renderToStaticMarkup(createElement(MusicPanel, {
      generationState: "idle",
      progress: null,
      lastLyrics: null,
      providerKeys: null,
      onGenerate: () => undefined,
      onCancel: () => undefined,
      onOpenAiSettings: () => undefined
    }));
    const assistantHtml = renderToStaticMarkup(createElement(AssistantPanel, {
      projectId: "project-1",
      providerKeys: null,
      messages: [],
      sending: false,
      statusMessage: null,
      chatError: null,
      onSend: () => undefined,
      onCancel: () => undefined,
      onReset: () => undefined,
      onUndoEdit: () => undefined,
      onOpenAiSettings: () => undefined
    }));

    expect(musicHtml).toContain("Loading Gemini settings…");
    expect(musicHtml).toMatch(/<button[^>]*disabled=""/);
    expect(assistantHtml).toContain("Loading Gemini settings…");
    expect(assistantHtml).toMatch(/<textarea[^>]*disabled=""/);
  });

  it("uses the shared neutral key pill for missing Gemini keys", () => {
    const musicHtml = renderToStaticMarkup(createElement(MusicPanel, {
      generationState: "idle",
      progress: null,
      lastLyrics: null,
      providerKeys: missingGeminiKey,
      onGenerate: () => undefined,
      onCancel: () => undefined,
      onOpenAiSettings: () => undefined
    }));
    const assistantHtml = renderToStaticMarkup(createElement(AssistantPanel, {
      projectId: "project-1",
      providerKeys: missingGeminiKey,
      messages: [],
      sending: false,
      statusMessage: null,
      chatError: null,
      onSend: () => undefined,
      onCancel: () => undefined,
      onReset: () => undefined,
      onUndoEdit: () => undefined,
      onOpenAiSettings: () => undefined
    }));

    for (const html of [musicHtml, assistantHtml]) {
      expect(html).toContain("data-api-key-prompt");
      expect(html).toContain("rounded-full");
      expect(html).toContain("bg-white/[0.07]");
      // Neutral pill: no glow, no tinted border.
      expect(html).not.toMatch(/0_0_14px|0_0_20px|border-cyan|drop-shadow/);
      expect(html).not.toMatch(/border-amber-300\/70|rounded-md border border-amber-400\/40/);
    }
  });

  it("pins the assistant composer and scrolls only the message thread", () => {
    const html = renderToStaticMarkup(createElement(AssistantPanel, {
      projectId: "project-1",
      providerKeys,
      messages: [{
        id: "message-1",
        role: "assistant",
        text: "A-very-long-token-that-must-wrap-without-growing-the-panel",
        createdAt: 1_700_000_000_000,
        editSummary: null,
        editId: null
      }],
      sending: false,
      statusMessage: null,
      chatError: "Request failed",
      onSend: () => undefined,
      onCancel: () => undefined,
      onReset: () => undefined,
      onUndoEdit: () => undefined,
      onOpenAiSettings: () => undefined
    }));

    expect(html).toContain("flex h-full");
    expect(html).toContain("data-assistant-thread");
    expect(html).toContain("data-assistant-composer");
    expect(html).toContain("overflow-y-auto");
    expect(html).toContain("[overflow-wrap:anywhere]");
    expect(html).toContain("data-assistant-error");
    // Errors use a neutral notice card, not a tinted red box.
    expect(html).not.toMatch(/bg-rose-500|bg-red-500\/10|border-rose/);
    expect(html).not.toMatch(/violet|purple|Let Gemini watch|type="checkbox"/i);
  });

  it("omits project revision text and bounds the AI dialog to the viewport", () => {
    const html = renderToStaticMarkup(createElement(AiConnectionDialog, {
      open: true,
      lastAgentEdit: null,
      onClose: () => undefined,
      onUndo: async () => undefined,
      onProviderKeysChanged: () => undefined
    }));

    expect(html).toContain("Set up AI connections");
    expect(html).toContain("max-h-[calc(100dvh-2rem)]");
    expect(html).toContain("data-provider-card");
    expect(html).toContain('data-provider-loading="true"');
    expect(html).toContain("Claude Code");
    expect(html).toContain("Checking Claude Code…");
    expect(html).toContain("Google Gemini");
    expect(html).toContain("Connect");
    expect(html).not.toMatch(/violet|purple/i);
    expect(html).not.toMatch(/Project revision|Codex/);
    expect(html).not.toContain("Allow connected CLI clients");
    expect(html).not.toContain('type="checkbox"');
  });
});

describe("Claude Code assistant engine", () => {
  function renderClaudePanel(input: {
    availability: "checking" | "available" | "missing";
    chatError?: string | null;
  }) {
    return renderToStaticMarkup(createElement(AssistantPanel, {
      projectId: "project-1",
      engine: "claude",
      claudeAvailability: input.availability,
      onEngineChange: () => undefined,
      providerKeys: null,
      messages: [],
      sending: false,
      statusMessage: null,
      chatError: input.chatError ?? null,
      onSend: () => undefined,
      onCancel: () => undefined,
      onReset: () => undefined,
      onUndoEdit: () => undefined,
      onOpenAiSettings: () => undefined
    }));
  }

  it("lets the user chat with Claude without a Gemini key", () => {
    const html = renderClaudePanel({ availability: "available" });
    expect(html).toContain('data-assistant-engine="claude"');
    expect(html).toContain("Tell Claude what to change");
    expect(html).toContain("Claude edits your timeline directly");
    expect(html).not.toMatch(/<textarea[^>]*disabled=""/);
    expect(html).not.toContain("Gemini API key");
  });

  it("explains how to install Claude Code when it is missing", () => {
    const html = renderClaudePanel({ availability: "missing" });
    expect(html).toContain("data-claude-missing");
    expect(html).toContain("claude.com/claude-code");
    expect(html).toMatch(/<textarea[^>]*disabled=""/);
  });

  it("names Claude Code in errors", () => {
    expect(renderClaudePanel({ availability: "available", chatError: "Not signed in" }))
      .toContain("Claude Code couldn’t complete this request");
  });
});

describe("assistant engines and chats", () => {
  function renderPanel(overrides: Record<string, unknown> = {}) {
    return renderToStaticMarkup(createElement(AssistantPanel, {
      projectId: "project-1",
      engine: "codex",
      engineStatuses: {
        codex: { engine: "codex", readiness: "ready", detail: null },
        "gemini-cli": { engine: "gemini-cli", readiness: "missing", detail: null },
        ollama: { engine: "ollama", readiness: "ready", detail: "qwen3:8b" }
      },
      onEngineChange: () => undefined,
      providerKeys,
      messages: [],
      sending: false,
      statusMessage: null,
      chatError: null,
      onSend: () => undefined,
      onCancel: () => undefined,
      onReset: () => undefined,
      onUndoEdit: () => undefined,
      onOpenAiSettings: () => undefined,
      chats: [],
      onNewChat: () => undefined,
      onOpenChat: () => undefined,
      ...overrides
    }));
  }

  it("names the chosen engine with its logo and lets a ready CLI chat", () => {
    const html = renderPanel();
    expect(html).toContain('data-assistant-engine="codex"');
    expect(html).toContain("Codex CLI");
    expect(html).toContain("OpenAI · your CLI");
    expect(html).toContain("Tell Codex what to change");
    expect(html).not.toMatch(/<textarea[^>]*disabled=""/);
  });

  it("explains how to set up an engine that is not installed", () => {
    const html = renderPanel({ engine: "gemini-cli" });
    expect(html).toContain('data-assistant-engine-setup="gemini-cli"');
    expect(html).toContain("npm install -g @google/gemini-cli");
    expect(html).toMatch(/<textarea[^>]*disabled=""/);
  });

  it("asks for an OpenAI key before GPT can edit", () => {
    const html = renderPanel({ engine: "openai" });
    expect(html).toContain("Add your OpenAI API key");
    expect(html).toContain("Add API key");
  });

  it("shows the chat bar with history, new chat and delete", () => {
    const html = renderPanel({
      messages: [{ id: "m1", role: "user", text: "Add zooms", createdAt: 1, editSummary: null, editId: null }]
    });
    expect(html).toContain("data-assistant-chat-title");
    expect(html).toContain(">Add zooms<");
    expect(html).toContain('aria-label="Previous chats"');
    expect(html).toContain('aria-label="New chat"');
    expect(html).toContain('aria-label="Delete this chat"');
  });
});
