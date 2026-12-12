import { describe, expect, it } from "vitest";
import { createAuxHistory, getChangedFields } from "../src/renderer/editor/aux-history";

type Aux = { keyframes: number[]; subtitles: string[]; cursor: { size: number } | null };

describe("undo for edits that leave the clips alone", () => {
  it("compares fields by value", () => {
    const before: Aux = { keyframes: [1], subtitles: ["a"], cursor: { size: 1 } };
    expect(getChangedFields(before, { ...before, cursor: { size: 1 } })).toEqual([]);
    expect(getChangedFields(before, { ...before, keyframes: [1, 2] })).toEqual(["keyframes"]);
  });

  it("adds a step, undoes only what the edit changed, and redoes it", () => {
    const history = createAuxHistory<Aux>();
    const clips = [{ id: "a" }];
    const before: Aux = { keyframes: [], subtitles: ["hello"], cursor: null };
    const after: Aux = { ...before, keyframes: [2] };
    expect(history.record(before, before)).toBeNull();

    const updater = history.record<{ id: string }>(before, after)!;
    const copy = updater(clips);
    expect(copy).not.toBe(clips);
    expect(copy).toEqual(clips);

    // A subtitle typed after the keyframe survives undoing the keyframe.
    const now: Aux = { ...after, subtitles: ["hello there"] };
    expect(history.step(copy, clips, now)).toEqual({ keyframes: [], subtitles: ["hello there"], cursor: null });
    expect(history.step(clips, copy, { ...now, keyframes: [] })).toEqual(now);

    // Other undo steps (a clip drag) leave the project alone.
    expect(history.step([{ id: "b" }], clips, now)).toBeNull();
  });
});
