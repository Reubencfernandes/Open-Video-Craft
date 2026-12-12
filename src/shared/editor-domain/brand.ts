/**
 * Adds the saved brand kit to a project: a watermark, an intro clip before
 * everything, an outro clip after everything, and a name lower third.
 */
import { applyEditorOperations, getEditorDuration } from "./operations";
import type {
  BrandKitPart,
  EditorStateSnapshot,
  LowerThird,
  TextFontFamily,
  TimelineSegment,
  WatermarkCorner
} from "./types";

export interface BrandKitClip {
  importId: string;
  /** Seconds. */
  duration: number;
}

export interface BrandKitInput {
  color: string;
  font: TextFontFamily;
  watermark: { corner: WatermarkCorner; opacity: number; size: number };
  lowerThird: { name: string; role: string };
  logoImportId?: string | null;
  intro?: BrandKitClip | null;
  outro?: BrandKitClip | null;
}

export interface BrandKitResult {
  state: EditorStateSnapshot;
  added: BrandKitPart[];
  /** Parts already in the project or that the kit has nothing for. */
  skipped: BrandKitPart[];
}

/** How long the lower third stays up, in seconds. */
export const lowerThirdDuration = 5;

/** Which brand parts the project has right now. */
export function getBrandPartState(state: EditorStateSnapshot): Record<BrandKitPart, boolean> {
  const has = (id: string | null | undefined) => Boolean(id && state.timelineSegments.some((segment) => segment.id === id));
  return {
    watermark: Boolean(state.watermark),
    intro: has(state.brandParts?.introSegmentId),
    outro: has(state.brandParts?.outroSegmentId),
    lower_third: Boolean(state.lowerThird)
  };
}

export function addBrandKitParts(
  state: EditorStateSnapshot,
  kit: BrandKitInput,
  parts: readonly BrandKitPart[]
): BrandKitResult {
  let next = structuredClone(state);
  const active = getBrandPartState(next);
  const wanted = new Set(parts);
  const added: BrandKitPart[] = [];
  const skipped: BrandKitPart[] = [];
  const brandParts = { introSegmentId: null, outroSegmentId: null, ...next.brandParts };

  // The intro goes first: it moves everything else later.
  if (wanted.has("intro")) {
    if (active.intro || !kit.intro || !(kit.intro.duration > 0)) skipped.push("intro");
    else {
      const duration = kit.intro.duration;
      next = insertTimeAtStart(next, duration);
      const segment: TimelineSegment = {
        id: `${kit.intro.importId}:segment-brand-intro`,
        itemId: kit.intro.importId,
        track: "video",
        lane: 0,
        start: 0,
        end: duration,
        sourceStart: 0
      };
      next.timelineSegments = [segment, ...next.timelineSegments];
      brandParts.introSegmentId = segment.id;
      added.push("intro");
    }
  }

  if (wanted.has("outro")) {
    if (active.outro || !kit.outro || !(kit.outro.duration > 0)) skipped.push("outro");
    else {
      const end = getEditorDuration(next);
      const segment: TimelineSegment = {
        id: `${kit.outro.importId}:segment-brand-outro`,
        itemId: kit.outro.importId,
        track: "video",
        lane: 0,
        start: end,
        end: end + kit.outro.duration,
        sourceStart: 0
      };
      next.timelineSegments = [...next.timelineSegments, segment];
      // A trim that ran to the old end keeps running to the new one.
      if (next.trimRange.end >= end - 0.01) next.trimRange = { ...next.trimRange, end: segment.end };
      brandParts.outroSegmentId = segment.id;
      added.push("outro");
    }
  }

  if (wanted.has("lower_third")) {
    const name = kit.lowerThird.name.trim();
    const introEnd = next.timelineSegments.find((segment) => segment.id === brandParts.introSegmentId)?.end ?? 0;
    const outroStart = next.timelineSegments.find((segment) => segment.id === brandParts.outroSegmentId)?.start ?? getEditorDuration(next);
    const start = introEnd + 0.5;
    const end = Math.min(start + lowerThirdDuration, outroStart);
    if (active.lower_third || !name || end - start < 1) skipped.push("lower_third");
    else {
      next.lowerThird = {
        start,
        end,
        name,
        role: kit.lowerThird.role.trim(),
        color: kit.color,
        fontFamily: kit.font
      };
      added.push("lower_third");
    }
  }

  if (wanted.has("watermark")) {
    if (active.watermark || !kit.logoImportId) skipped.push("watermark");
    else {
      next.watermark = { importId: kit.logoImportId, ...kit.watermark };
      added.push("watermark");
    }
  }

  next.brandParts = brandParts;
  return { state: next, added, skipped };
}

/** Takes one brand part back out of the project. */
export function removeBrandKitPart(state: EditorStateSnapshot, part: BrandKitPart): EditorStateSnapshot {
  if (part === "watermark") return { ...state, watermark: null };
  if (part === "lower_third") return { ...state, lowerThird: null };
  const brandParts = { introSegmentId: null, outroSegmentId: null, ...state.brandParts };
  const segmentId = part === "intro" ? brandParts.introSegmentId : brandParts.outroSegmentId;
  const cleared = {
    ...brandParts,
    ...(part === "intro" ? { introSegmentId: null } : { outroSegmentId: null })
  };
  if (!segmentId || !state.timelineSegments.some((segment) => segment.id === segmentId)) {
    return { ...state, brandParts: cleared };
  }
  const previousEnd = getEditorDuration(state);
  const next = applyEditorOperations(state, [{ type: "delete_clip", segmentId, ripple: part === "intro" }]).state;
  const end = getEditorDuration(next);
  if (part === "outro" && next.trimRange.end >= previousEnd - 0.01) {
    next.trimRange = { ...next.trimRange, end };
  }
  return { ...next, brandParts: cleared };
}

/** Moves everything on the timeline later by `seconds`, opening a gap at 0. */
export function insertTimeAtStart(state: EditorStateSnapshot, seconds: number): EditorStateSnapshot {
  const shift = <T extends { start: number; end: number }>(item: T): T => ({ ...item, start: item.start + seconds, end: item.end + seconds });
  const lowerThird: LowerThird | null = state.lowerThird ? shift(state.lowerThird) : null;
  return {
    ...state,
    timelineSegments: state.timelineSegments.map(shift),
    subtitles: state.subtitles.map((subtitle) => ({
      ...shift(subtitle),
      words: subtitle.words?.map(shift)
    })),
    textOverlays: (state.textOverlays ?? []).map(shift),
    shapeOverlays: (state.shapeOverlays ?? []).map(shift),
    zoomEffects: state.zoomEffects.map(shift),
    speedEffects: state.speedEffects.map(shift),
    markers: (state.markers ?? []).map((marker) => ({ ...marker, time: marker.time + seconds })),
    lowerThird,
    redactions: (state.redactions ?? []).map((redaction) => ({
      ...shift(redaction),
      track: redaction.track?.map((key) => ({ ...key, time: key.time + seconds })) ?? null
    })),
    trimRange: {
      start: state.trimRange.start > 0 ? state.trimRange.start + seconds : 0,
      end: state.trimRange.end > 0 ? state.trimRange.end + seconds : 0
    }
  };
}
