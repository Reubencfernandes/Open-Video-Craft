/**
 * Placement of the floating speaker-notes window: a small card in the top
 * right of the screen the recorder is on, clear of the screen edge.
 */
type Rect = { x: number; y: number; width: number; height: number };

export const speakerNotesSize = { width: 300, height: 240 };
const speakerNotesMargin = 24;

export function getSpeakerNotesBounds(workArea: Rect): Rect {
  const width = Math.max(200, Math.min(speakerNotesSize.width, workArea.width - speakerNotesMargin * 2));
  const height = Math.max(140, Math.min(speakerNotesSize.height, workArea.height - speakerNotesMargin * 2));
  return {
    x: Math.round(workArea.x + workArea.width - width - speakerNotesMargin),
    y: Math.round(workArea.y + speakerNotesMargin),
    width,
    height
  };
}
