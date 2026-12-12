/** Where a hidden area's box is at a moment, following its tracked path. */
import type { Redaction } from "./types";

export function getRedactionBoxAt(redaction: Redaction, time: number): { x: number; y: number } {
  const track = redaction.follow ? redaction.track : null;
  if (!track || track.length === 0) return { x: redaction.x, y: redaction.y };
  if (time <= track[0].time) return { x: track[0].x, y: track[0].y };
  const last = track[track.length - 1];
  if (time >= last.time) return { x: last.x, y: last.y };
  let index = 1;
  while (index < track.length - 1 && track[index].time < time) index += 1;
  const from = track[index - 1];
  const to = track[index];
  const ratio = (time - from.time) / Math.max(1e-6, to.time - from.time);
  return { x: from.x + (to.x - from.x) * ratio, y: from.y + (to.y - from.y) * ratio };
}
