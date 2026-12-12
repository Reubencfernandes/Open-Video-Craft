/**
 * Undo steps for edits that leave the timeline clips alone (keyframes, the
 * cursor, the canvas, track settings). The timeline's undo stack holds clip
 * arrays, so such an edit puts a copy of the clips on it; the copy remembers
 * the array it replaced and the fields the edit changed. Undo and redo then
 * put back only those fields, so anything changed since stays as it is.
 */
type AuxStep<A> = { from: readonly unknown[]; before: Partial<A>; after: Partial<A> };

/** The fields that differ, compared by value. */
export function getChangedFields<A extends object>(before: A, after: A): (keyof A)[] {
  return (Object.keys(after) as (keyof A)[]).filter((key) =>
    before[key] !== after[key] && JSON.stringify(before[key]) !== JSON.stringify(after[key])
  );
}

function pickFields<A extends object>(value: A, keys: (keyof A)[]): Partial<A> {
  return Object.fromEntries(keys.map((key) => [key, value[key]])) as Partial<A>;
}

export function createAuxHistory<A extends object>() {
  const steps = new WeakMap<readonly unknown[], AuxStep<A>>();
  return {
    /**
     * Prepares an undo step for an edit from `before` to `after`. Returns null
     * when nothing changed, otherwise a timeline updater for keepEqual commits.
     */
    record<T>(before: A, after: A): ((segments: T[]) => T[]) | null {
      const changed = getChangedFields(before, after);
      if (changed.length === 0) return null;
      const step = { before: pickFields(before, changed), after: pickFields(after, changed) };
      return (segments) => {
        const copy = segments.slice();
        steps.set(copy, { from: segments, ...step });
        return copy;
      };
    },
    /** What to restore when undo or redo moves the clips from one array to another. */
    step(from: readonly unknown[], to: readonly unknown[], current: A): A | null {
      const undone = steps.get(from);
      if (undone?.from === to) return { ...current, ...undone.before };
      const redone = steps.get(to);
      if (redone?.from === from) return { ...current, ...redone.after };
      return null;
    }
  };
}
