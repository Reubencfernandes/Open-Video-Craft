/**
 * Keyframe animation in the editor: what the camera and text look like at the
 * playhead, and every way of changing their keyframes (the Animate panel,
 * dragging in the preview, the diamonds on the timeline).
 *
 * A property with keyframes is edited by keying it at the playhead; one
 * without keeps its plain value. Preview drags show a draft while they run
 * and turn into one keyframe edit when they pause.
 */
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  animateTextOverlay,
  createReadyMove,
  getAnimatedValues,
  getKeyframeTrack,
  keyframeProperties,
  type CameraFrame,
  type EditorEditOperation,
  type Keyframe,
  type KeyframeEasing,
  type KeyframeProperty,
  type KeyframeTarget,
  type ReadyMove,
  type TextOverlay
} from "../../shared/editor-domain";

/** The preview frame is 16:9; the camera's height in percent of it is its width × 16/9. */
const frameAspect = 16 / 9;
const draftPause = 280;

export type KeyframeValues = Record<KeyframeProperty, number>;

export function getCameraCentre(frame: CameraFrame): { x: number; y: number } {
  return { x: frame.x + frame.size / 2, y: frame.y + frame.size * frameAspect / 2 };
}

/** The camera frame at `time`: x/y move its centre, scale its size. */
export function animateCameraFrame(frame: CameraFrame, keyframes: readonly Keyframe[], time: number): CameraFrame {
  const values = getAnimatedValues(keyframes, "camera", time);
  if (values.x === undefined && values.y === undefined && values.scale === undefined) return frame;
  const centre = getCameraCentre(frame);
  const size = Math.max(4, Math.min(100, frame.size * (values.scale ?? 1)));
  return {
    x: (values.x ?? centre.x) - size / 2,
    y: (values.y ?? centre.y) - size * frameAspect / 2,
    size
  };
}

function round(value: number, places = 2): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

type Params = {
  keyframes: Keyframe[];
  currentTime: number;
  cameraFrame: CameraFrame;
  setCameraFrame: Dispatch<SetStateAction<CameraFrame>>;
  textOverlays: TextOverlay[];
  updateTextOverlay: (id: string, updates: Partial<TextOverlay>) => void;
  /** Applies operations to the project as one undoable edit. */
  applyEdit: (operations: EditorEditOperation[]) => void;
};

export function useKeyframeEditing(params: Params) {
  const { keyframes, currentTime, cameraFrame, textOverlays } = params;
  const [cameraDraft, setCameraDraft] = useState<CameraFrame | null>(null);
  const [textDraft, setTextDraft] = useState<{ id: string; x: number; y: number } | null>(null);
  const [newEasing, setNewEasing] = useState<KeyframeEasing>("smooth");
  const timer = useRef<number | null>(null);
  const latest = useRef(params);
  latest.current = params;
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  const playhead = round(currentTime);
  const cameraAnimated = keyframes.some((key) => key.target === "camera");
  const animatedCameraFrame = cameraDraft ?? animateCameraFrame(cameraFrame, keyframes, currentTime);
  const cameraOpacity = getAnimatedValues(keyframes, "camera", currentTime).opacity;
  const animatedTextOverlays = useMemo(
    () => textOverlays.map((overlay) => {
      const animated = animateTextOverlay(overlay, keyframes, currentTime);
      return textDraft?.id === overlay.id ? { ...animated, x: textDraft.x, y: textDraft.y } : animated;
    }),
    [textOverlays, keyframes, currentTime, textDraft]
  );

  function hasTrack(target: KeyframeTarget, property: KeyframeProperty): boolean {
    return latest.current.keyframes.some((key) => key.target === target && key.property === property);
  }

  function keyAt(target: KeyframeTarget, values: Partial<KeyframeValues>, time = playhead): EditorEditOperation {
    const existing = latest.current.keyframes.filter((key) => key.target === target && Math.abs(key.time - time) < 0.01);
    return {
      type: "set_keyframes",
      target,
      keyframes: Object.entries(values).map(([property, value]) => ({
        property: property as KeyframeProperty,
        time,
        value: round(value as number, 3),
        easing: existing.find((key) => key.property === property)?.easing ?? existing[0]?.easing ?? newEasing
      }))
    };
  }

  function schedule(commit: () => void) {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      commit();
    }, draftPause);
  }

  /** Stands in for setCameraFrame while the camera is animated. */
  const setCameraFrameKeyed: Dispatch<SetStateAction<CameraFrame>> = (action) => {
    if (!cameraAnimated) {
      params.setCameraFrame(action);
      return;
    }
    const next = typeof action === "function" ? action(animatedCameraFrame) : action;
    setCameraDraft(next);
    schedule(() => {
      const { cameraFrame: base, keyframes: current } = latest.current;
      const keyed = (property: KeyframeProperty) => current.some((key) => key.target === "camera" && key.property === property);
      const centre = getCameraCentre(next);
      const baseCentre = getCameraCentre(base);
      const size = keyed("scale") ? base.size : next.size;
      const plainCentre = { x: keyed("x") ? baseCentre.x : centre.x, y: keyed("y") ? baseCentre.y : centre.y };
      latest.current.setCameraFrame({ x: plainCentre.x - size / 2, y: plainCentre.y - size * frameAspect / 2, size });
      const values: Partial<KeyframeValues> = {};
      if (keyed("x")) values.x = centre.x;
      if (keyed("y")) values.y = centre.y;
      if (keyed("scale")) values.scale = next.size / Math.max(1, base.size);
      if (Object.keys(values).length > 0) latest.current.applyEdit([keyAt("camera", values)]);
      setCameraDraft(null);
    });
  };

  /** A drag of a text overlay in the preview. */
  function moveTextOverlay(id: string, x: number, y: number) {
    const target: KeyframeTarget = `text:${id}`;
    if (!hasTrack(target, "x") && !hasTrack(target, "y")) {
      params.updateTextOverlay(id, { x, y });
      return;
    }
    setTextDraft({ id, x, y });
    schedule(() => {
      const values: Partial<KeyframeValues> = {};
      if (hasTrack(target, "x")) values.x = x;
      if (hasTrack(target, "y")) values.y = y;
      const plain: Partial<TextOverlay> = {};
      if (!hasTrack(target, "x")) plain.x = x;
      if (!hasTrack(target, "y")) plain.y = y;
      if (Object.keys(plain).length > 0) latest.current.updateTextOverlay(id, plain);
      latest.current.applyEdit([keyAt(target, values)]);
      setTextDraft(null);
    });
  }

  /** The target's values at the playhead, as the Animate panel shows them. */
  function valuesAt(target: KeyframeTarget): KeyframeValues {
    const animated = getAnimatedValues(keyframes, target, currentTime);
    if (target === "camera") {
      const centre = getCameraCentre(cameraFrame);
      return { x: animated.x ?? centre.x, y: animated.y ?? centre.y, scale: animated.scale ?? 1, opacity: animated.opacity ?? 1 };
    }
    const overlay = textOverlays.find((item) => `text:${item.id}` === target);
    return { x: animated.x ?? overlay?.x ?? 50, y: animated.y ?? overlay?.y ?? 50, scale: animated.scale ?? 1, opacity: animated.opacity ?? 1 };
  }

  function keyedAtPlayhead(target: KeyframeTarget): Set<KeyframeProperty> {
    return new Set(keyframes.filter((key) => key.target === target && Math.abs(key.time - playhead) < 0.05).map((key) => key.property));
  }

  /** Every animated target, with one diamond per keyframe time. */
  const lanes = useMemo(() => {
    const targets = [...new Set(keyframes.map((key) => key.target))];
    return targets.map((target) => {
      const times = new Map<number, KeyframeEasing>();
      for (const property of keyframeProperties) {
        for (const key of getKeyframeTrack(keyframes, target, property)) {
          const time = round(key.time);
          if (!times.has(time)) times.set(time, key.easing);
        }
      }
      return { target, points: [...times.entries()].sort((a, b) => a[0] - b[0]).map(([time, easing]) => ({ time, easing })) };
    });
  }, [keyframes]);

  return {
    playhead,
    newEasing,
    animatedCameraFrame,
    cameraOpacity,
    setCameraFrameKeyed,
    animatedTextOverlays,
    moveTextOverlay,
    valuesAt,
    keyedAtPlayhead,
    /** Keys one property at the playhead (the panel's sliders). */
    setValue(target: KeyframeTarget, property: KeyframeProperty, value: number) {
      params.applyEdit([keyAt(target, { [property]: value })]);
    },
    /** The diamond next to a property: adds a keyframe at the playhead, or removes the one there. */
    toggleKey(target: KeyframeTarget, property: KeyframeProperty) {
      const here = keyframes.find((key) => key.target === target && key.property === property && Math.abs(key.time - playhead) < 0.05);
      if (here) params.applyEdit([{ type: "remove_keyframes", target, property, times: [here.time] }]);
      else params.applyEdit([keyAt(target, { [property]: valuesAt(target)[property] })]);
    },
    /** Sets the easing of the keyframes at the playhead, and of new ones. */
    setEasing(target: KeyframeTarget, easing: KeyframeEasing) {
      setNewEasing(easing);
      const here = keyframes.filter((key) => key.target === target && Math.abs(key.time - playhead) < 0.05);
      if (here.length > 0) {
        params.applyEdit([{ type: "set_keyframes", target, keyframes: here.map((key) => ({ property: key.property, time: key.time, value: key.value, easing })) }]);
      }
    },
    applyMove(target: KeyframeTarget, move: ReadyMove) {
      params.applyEdit([{ type: "set_keyframes", target, keyframes: createReadyMove(move, playhead, valuesAt(target)) }]);
    },
    clearTarget(target: KeyframeTarget) {
      params.applyEdit([{ type: "remove_keyframes", target }]);
    },
    /** A diamond on the timeline moved: every keyframe of the target at that time moves with it. */
    retime(target: KeyframeTarget, from: number, to: number) {
      const moving = keyframes.filter((key) => key.target === target && Math.abs(key.time - from) < 0.01);
      if (moving.length === 0 || Math.abs(from - to) < 0.01) return;
      params.applyEdit([
        { type: "remove_keyframes", target, times: [from] },
        { type: "set_keyframes", target, keyframes: moving.map((key) => ({ property: key.property, time: round(to), value: key.value, easing: key.easing })) }
      ]);
    },
    setEasingAtTime(target: KeyframeTarget, time: number, easing: KeyframeEasing) {
      const here = keyframes.filter((key) => key.target === target && Math.abs(key.time - time) < 0.01);
      if (here.length === 0) return;
      params.applyEdit([{ type: "set_keyframes", target, keyframes: here.map((key) => ({ property: key.property, time: key.time, value: key.value, easing })) }]);
    },
    removeAtTime(target: KeyframeTarget, time: number) {
      params.applyEdit([{ type: "remove_keyframes", target, times: [time] }]);
    },
    lanes
  };
}

export type KeyframeEditing = ReturnType<typeof useKeyframeEditing>;
