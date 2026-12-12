/**
 * The Audio tool's Before / After buttons. Both versions of 8 s from the
 * playhead are rendered once by the export's own FFmpeg chain, so switching
 * between them is instant and keeps the position.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { CleanupListen } from "./panels/AudioCleanupSection";
import type { MusicDucking, TimelineSegment, VoiceCleanup } from "./types";

type Rendered = { key: string; before: HTMLAudioElement; after: HTMLAudioElement; urls: string[] };

export function useCleanupPreview(params: {
  projectId: string | null;
  /** Off when the Audio tool closes: stops and frees the rendered audio. */
  active: boolean;
  currentTime: number;
  timelineSegments: TimelineSegment[];
  audioLevels: Record<string, { volume: number; muted: boolean }>;
  masterVolume: number;
  backgroundAudioIds: string[];
  voiceCleanup: VoiceCleanup;
  musicDucking: MusicDucking;
  /** Called before playing, so the editor's own playback stops. */
  onBeforePlay: () => void;
}): CleanupListen {
  const [status, setStatus] = useState<CleanupListen["status"]>("idle");
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<"before" | "after" | null>(null);
  const renderedRef = useRef<Rendered | null>(null);
  const playingRef = useRef<"before" | "after" | null>(null);
  const requestRef = useRef(0);

  const release = useCallback(() => {
    const rendered = renderedRef.current;
    renderedRef.current = null;
    if (!rendered) return;
    rendered.before.pause();
    rendered.after.pause();
    rendered.urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const stop = useCallback(() => {
    renderedRef.current?.before.pause();
    renderedRef.current?.after.pause();
    playingRef.current = null;
    setPlaying(null);
  }, []);

  useEffect(() => {
    if (params.active) return;
    requestRef.current += 1;
    stop();
    release();
    setStatus("idle");
    setError(null);
  }, [params.active, release, stop]);
  useEffect(() => () => release(), [release]);

  const request = {
    timelineSegments: params.timelineSegments,
    audioLevels: params.audioLevels,
    masterVolume: params.masterVolume,
    backgroundAudioIds: params.backgroundAudioIds,
    voiceCleanup: params.voiceCleanup,
    musicDucking: params.musicDucking
  };
  const key = `${JSON.stringify(request)}@${params.currentTime.toFixed(1)}`;

  const play = useCallback((which: "before" | "after", rendered: Rendered) => {
    const from = playingRef.current ? rendered[playingRef.current] : null;
    const to = rendered[which];
    to.currentTime = from && !from.ended ? from.currentTime : 0;
    from?.pause();
    playingRef.current = which;
    setPlaying(which);
    void to.play().catch(() => stop());
  }, [stop]);

  const onPlay = useCallback((which: "before" | "after") => {
    if (playingRef.current === which) {
      stop();
      return;
    }
    const projectId = params.projectId;
    if (!projectId) return;
    params.onBeforePlay();
    if (renderedRef.current?.key === key) {
      play(which, renderedRef.current);
      return;
    }
    stop();
    release();
    const id = ++requestRef.current;
    setStatus("loading");
    setError(null);
    window.openVideoCraft.editor.previewAudioCleanup({ projectId, time: params.currentTime, ...request })
      .then((result) => {
        if (id !== requestRef.current) return;
        const urls = [result.before, result.after].map((bytes) => URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "audio/mpeg" })));
        const [before, after] = urls.map((url) => {
          const audio = new Audio(url);
          audio.addEventListener("ended", () => {
            if (playingRef.current && renderedRef.current?.[playingRef.current] === audio) stop();
          });
          return audio;
        });
        renderedRef.current = { key, before, after, urls };
        setStatus("ready");
        play(which, renderedRef.current);
      })
      .catch((reason: unknown) => {
        if (id !== requestRef.current) return;
        setStatus("error");
        setError(reason instanceof Error ? reason.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "Couldn't prepare the preview.");
      });
    // `request` is rebuilt every render; `key` stands for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, params.projectId, params.currentTime, params.onBeforePlay, play, release, stop]);

  return { status, error, playing, onPlay };
}
