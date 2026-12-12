/**
 * Which engine drives the editing assistant (remembered per user), and
 * whether each engine is ready: CLIs installed, API keys added, Ollama
 * running with a model.
 */
import { useCallback, useEffect, useState } from "react";
import {
  assistantEngines,
  type AssistantEngine,
  type AssistantEngineReadiness,
  type AssistantEngineStatus
} from "../../shared/types";
import type { ClaudeAvailability } from "./panels/AssistantPanel";

export const assistantEngineStorageKey = "open-video-craft:assistant-engine";

export function readAssistantEngine(storage: Pick<Storage, "getItem"> | null): AssistantEngine {
  try {
    const stored = storage?.getItem(assistantEngineStorageKey);
    return assistantEngines.includes(stored as AssistantEngine) ? stored as AssistantEngine : "claude";
  } catch {
    return "claude";
  }
}

export type AssistantEngineReadinessMap = Partial<Record<AssistantEngine, AssistantEngineStatus>>;

export function useAssistantEngine(panelOpen: boolean) {
  const [engine, setEngineState] = useState<AssistantEngine>(() =>
    readAssistantEngine(typeof window === "undefined" ? null : window.localStorage)
  );
  const [statuses, setStatuses] = useState<AssistantEngineReadinessMap>({});
  const [checking, setChecking] = useState(false);

  const refresh = useCallback(() => {
    const api = window.openVideoCraft.assistant;
    if (!api) return () => undefined;
    let cancelled = false;
    setChecking(true);
    api.getEngineStatuses()
      .then((list) => {
        if (cancelled) return;
        setStatuses(Object.fromEntries(list.map((status) => [status.engine, status])));
      })
      .catch(() => {
        if (!cancelled) setStatuses({});
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => { cancelled = true; };
  }, []);

  // Check each time the panel opens, so installing a CLI, adding a key or
  // starting Ollama takes effect without restarting the app.
  useEffect(() => {
    if (!panelOpen) return undefined;
    return refresh();
  }, [panelOpen, refresh]);

  function setEngine(next: AssistantEngine) {
    setEngineState(next);
    try {
      window.localStorage.setItem(assistantEngineStorageKey, next);
    } catch {
      // Private windows may refuse storage; the choice still applies now.
    }
  }

  function readinessOf(target: AssistantEngine): AssistantEngineReadiness {
    // Until the first check answers, every engine shows as checking.
    return statuses[target]?.readiness ?? "checking";
  }

  const claudeReadiness = readinessOf("claude");
  const claudeAvailability: ClaudeAvailability = claudeReadiness === "ready"
    ? "available"
    : claudeReadiness === "checking" ? "checking" : "missing";

  return { engine, setEngine, statuses, checking, refresh, claudeAvailability };
}
