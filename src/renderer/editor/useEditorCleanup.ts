/**
 * Clean up tool state: which pauses and filler words to cut, the review list,
 * and applying every chosen cut as one undo step.
 *
 * Pauses need to know where the timeline has sound. Main measures that from
 * the media files for the timeline as it is now, so nothing is saved first;
 * it is measured again whenever the clips or their levels change.
 */
import { useEffect, useMemo, useState } from "react";
import {
  cleanupCutRanges,
  countFillerWords,
  cutRangesLength,
  defaultFillerWords,
  defaultPauseOptions,
  findFillerCandidates,
  findPauseCandidates
} from "../../shared/editor-domain";
import type {
  AudioLevelState,
  CleanupCandidate,
  FillerWordKey,
  PauseOptions,
  TimeRange
} from "../../shared/editor-domain";
import type { SubtitleSegment, TimelineSegment } from "./types";

type Audibility =
  | { status: "idle" }
  | { status: "loading"; key: string }
  | { status: "ready"; key: string; audible: TimeRange[] }
  | { status: "error"; key: string; message: string };

export interface CleanupResult {
  cuts: number;
  savedSeconds: number;
  durationAfter: number;
}

export function useEditorCleanup(params: {
  projectId: string | null;
  /** The Clean up tool is open; sound is only measured while it is. */
  active: boolean;
  subtitles: SubtitleSegment[];
  timelineSegments: TimelineSegment[];
  audioLevels: AudioLevelState;
  backgroundAudioIds: string[];
  /** Applies the cuts as one undo step; throws if the edit is invalid. */
  onApply: (cuts: TimeRange[]) => void;
  onUndo: () => void;
}) {
  const [pausesOn, setPausesOn] = useState(true);
  const [pauseOptions, setPauseOptions] = useState<PauseOptions>(defaultPauseOptions);
  const [fillersOn, setFillersOn] = useState(true);
  const [fillerWords, setFillerWords] = useState<FillerWordKey[]>([...defaultFillerWords]);
  /** Ticks the user changed in the review list, by candidate id. */
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [audibility, setAudibility] = useState<Audibility>({ status: "idle" });
  const [result, setResult] = useState<CleanupResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const duration = useMemo(
    () => params.timelineSegments.reduce((maximum, segment) => Math.max(maximum, segment.end), 0),
    [params.timelineSegments]
  );
  const soundKey = useMemo(
    () => JSON.stringify([params.projectId, params.timelineSegments, params.audioLevels, params.backgroundAudioIds]),
    [params.projectId, params.timelineSegments, params.audioLevels, params.backgroundAudioIds]
  );

  useEffect(() => {
    if (!params.active || !params.projectId || params.timelineSegments.length === 0) return;
    if (audibility.status !== "idle" && audibility.key === soundKey) return;
    let cancelled = false;
    // Wait for drags and typing to settle before reading the files.
    const timer = window.setTimeout(() => {
      setAudibility({ status: "loading", key: soundKey });
      window.openVideoCraft.editor.findAudibleRanges({
        projectId: params.projectId!,
        timelineSegments: params.timelineSegments,
        audioLevels: params.audioLevels,
        backgroundAudioIds: params.backgroundAudioIds
      }).then(
        (found) => { if (!cancelled) setAudibility({ status: "ready", key: soundKey, audible: found.audible }); },
        (loadError: unknown) => {
          if (!cancelled) {
            setAudibility({
              status: "error",
              key: soundKey,
              message: loadError instanceof Error ? loadError.message : String(loadError)
            });
          }
        }
      );
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.active, soundKey]);

  const allFillers = useMemo(() => findFillerCandidates(params.subtitles), [params.subtitles]);
  const fillerCounts = useMemo(() => countFillerWords(allFillers), [allFillers]);
  const hasWordTimings = params.subtitles.some((subtitle) => (subtitle.words?.length ?? 0) > 0);
  const audible = audibility.status === "ready" && audibility.key === soundKey ? audibility.audible : null;

  const candidates = useMemo(() => {
    const pauses = pausesOn && audible ? findPauseCandidates(audible, duration, pauseOptions) : [];
    const fillers = fillersOn ? allFillers.filter((candidate) => candidate.word && fillerWords.includes(candidate.word)) : [];
    return [...pauses, ...fillers].sort((a, b) => a.start - b.start);
  }, [allFillers, audible, duration, fillerWords, fillersOn, pauseOptions, pausesOn]);

  const isCut = (candidate: CleanupCandidate) => overrides[candidate.id] ?? candidate.suggested;
  const chosen = candidates.filter(isCut);
  const cutRanges = cleanupCutRanges(chosen);
  const savedSeconds = cutRangesLength(cutRanges);

  function apply() {
    if (cutRanges.length === 0) return;
    setError(null);
    try {
      params.onApply(cutRanges);
      setResult({ cuts: cutRanges.length, savedSeconds, durationAfter: Math.max(0, duration - savedSeconds) });
      setOverrides({});
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : String(applyError));
    }
  }

  return {
    pausesOn,
    setPausesOn,
    pauseOptions,
    setPauseOptions: (patch: Partial<PauseOptions>) => setPauseOptions((current) => ({ ...current, ...patch })),
    fillersOn,
    setFillersOn,
    fillerWords,
    toggleFillerWord: (word: FillerWordKey) =>
      setFillerWords((current) => current.includes(word) ? current.filter((item) => item !== word) : [...current, word]),
    fillerCounts,
    hasWordTimings,
    pauseStatus: !params.projectId
      ? "unsaved" as const
      : audibility.status === "error" && audibility.key === soundKey
        ? "error" as const
        : audible
          ? "ready" as const
          : "loading" as const,
    pauseError: audibility.status === "error" ? audibility.message : null,
    candidates,
    isCut,
    setCut: (candidate: CleanupCandidate, cut: boolean) =>
      setOverrides((current) => ({ ...current, [candidate.id]: cut })),
    duration,
    cutCount: cutRanges.length,
    savedSeconds,
    apply,
    error,
    result,
    dismissResult: () => setResult(null),
    undo: () => {
      params.onUndo();
      setResult(null);
    }
  };
}

export type EditorCleanup = ReturnType<typeof useEditorCleanup>;
