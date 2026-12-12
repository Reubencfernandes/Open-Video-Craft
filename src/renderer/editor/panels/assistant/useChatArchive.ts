/**
 * Earlier assistant chats for one project, kept on this computer. Starting a
 * new chat moves the current one here; opening an old chat moves it back
 * into the panel (and the current one into the list).
 */
import { useCallback, useEffect, useState } from "react";
import type { AssistantEngine, GeminiChatMessage } from "../../../../shared/types";
import { assistantEngines } from "../../../../shared/types";

export type ArchivedChat = {
  id: string;
  engine: AssistantEngine;
  /** When the chat's last message was sent. */
  updatedAt: number;
  messages: GeminiChatMessage[];
};

const maxChats = 30;

export function chatArchiveKey(projectId: string) {
  return `open-video-craft:assistant-chats:${projectId}`;
}

export function readChatArchive(storage: Pick<Storage, "getItem"> | null, projectId: string): ArchivedChat[] {
  try {
    const parsed = JSON.parse(storage?.getItem(chatArchiveKey(projectId)) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is ArchivedChat =>
      Boolean(entry) &&
      typeof entry.id === "string" &&
      assistantEngines.includes(entry.engine) &&
      typeof entry.updatedAt === "number" &&
      Array.isArray(entry.messages) &&
      entry.messages.length > 0
    );
  } catch {
    return [];
  }
}

export function chatTitle(messages: GeminiChatMessage[]): string {
  return messages.find((message) => message.role === "user")?.text.trim() || "New chat";
}

export function formatChatWhen(timestamp: number, now = Date.now()): string {
  const date = new Date(timestamp);
  const today = new Date(now);
  const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (timestamp >= startOfToday) return `Today ${time}`;
  if (timestamp >= startOfToday - 86_400_000) return `Yesterday ${time}`;
  return date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

export function useChatArchive(projectId: string | null) {
  const [chats, setChats] = useState<ArchivedChat[]>([]);

  useEffect(() => {
    setChats(projectId ? readChatArchive(window.localStorage, projectId) : []);
  }, [projectId]);

  const write = useCallback((next: ArchivedChat[]) => {
    const bounded = next.slice(0, maxChats);
    setChats(bounded);
    if (!projectId) return;
    try {
      window.localStorage.setItem(chatArchiveKey(projectId), JSON.stringify(bounded));
    } catch {
      // Storage full or unavailable: the list still works for this session.
    }
  }, [projectId]);

  /** Put a finished chat at the top of the list. */
  const archive = useCallback((engine: AssistantEngine, messages: GeminiChatMessage[], current = chats) => {
    if (messages.length === 0) return current;
    const last = messages[messages.length - 1];
    const entry: ArchivedChat = {
      id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      engine,
      updatedAt: last.createdAt ?? Date.now(),
      messages
    };
    const next = [entry, ...current];
    write(next);
    return next;
  }, [chats, write]);

  /** Take a chat out of the list to reopen it, archiving the current one. */
  const open = useCallback((id: string, currentEngine: AssistantEngine, currentMessages: GeminiChatMessage[]) => {
    const chosen = chats.find((chat) => chat.id === id) ?? null;
    if (!chosen) return null;
    const rest = chats.filter((chat) => chat.id !== id);
    archive(currentEngine, currentMessages, rest);
    if (currentMessages.length === 0) write(rest);
    return chosen;
  }, [archive, chats, write]);

  return { chats, archive, open };
}
