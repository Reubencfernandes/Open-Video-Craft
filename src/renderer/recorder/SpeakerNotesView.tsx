/**
 * The floating speaker notes: a small always-on-top window that screen capture
 * skips, so what is written here stays on screen and out of the recording.
 * The text is kept between recordings.
 */
import { EyeOff, Minus, Plus, StickyNote, X } from "lucide-react";
import { useEffect, useState } from "react";

export const speakerNotesStorageKey = "ovc.recorder.speakerNotes";
const textSizeStorageKey = "ovc.recorder.speakerNotesSize";
const textSizes = [12, 14, 16, 19, 23, 28];

function readTextSize(): number {
  const stored = Number(localStorage.getItem(textSizeStorageKey));
  return textSizes.includes(stored) ? stored : 14;
}

export function SpeakerNotesView() {
  const [text, setText] = useState(() => localStorage.getItem(speakerNotesStorageKey) ?? "");
  const [textSize, setTextSize] = useState(readTextSize);

  useEffect(() => {
    localStorage.setItem(speakerNotesStorageKey, text);
  }, [text]);
  useEffect(() => {
    localStorage.setItem(textSizeStorageKey, String(textSize));
  }, [textSize]);

  const sizeIndex = textSizes.indexOf(textSize);
  const iconButton =
    "grid size-6 place-items-center rounded-md border-0 bg-transparent text-[#a3a3a3] hover:bg-white/[0.08] hover:text-white disabled:opacity-35 disabled:hover:bg-transparent";

  return (
    <main className="flex size-full flex-col bg-[#141416] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)]" data-speaker-notes>
      <header className="flex h-9 flex-none items-center gap-1.5 pl-3 pr-1.5 [-webkit-app-region:drag]">
        <StickyNote size={13} />
        <strong className="text-[11px] font-extrabold">Notes</strong>
        <div className="ml-auto flex items-center gap-0.5 [-webkit-app-region:no-drag]">
          <button
            className={iconButton}
            type="button"
            title="Smaller text"
            aria-label="Smaller text"
            disabled={sizeIndex <= 0}
            onClick={() => setTextSize(textSizes[Math.max(0, sizeIndex - 1)])}
          >
            <Minus size={13} />
          </button>
          <button
            className={iconButton}
            type="button"
            title="Bigger text"
            aria-label="Bigger text"
            disabled={sizeIndex >= textSizes.length - 1}
            onClick={() => setTextSize(textSizes[Math.min(textSizes.length - 1, sizeIndex + 1)])}
          >
            <Plus size={13} />
          </button>
          <button
            className={iconButton}
            type="button"
            title="Close notes"
            aria-label="Close notes"
            onClick={() => void window.openVideoCraft.windows.closeCurrent()}
          >
            <X size={14} />
          </button>
        </div>
      </header>
      <textarea
        className="min-h-0 flex-1 resize-none border-0 bg-transparent px-3 py-1 leading-[1.4] text-[#e5e5e5] outline-none placeholder:text-[#6b6b6b]"
        style={{ fontSize: textSize }}
        value={text}
        placeholder={"Write what you want to say.\nOnly you can see this."}
        spellCheck
        autoFocus
        aria-label="Speaker notes"
        data-speaker-notes-text
        onChange={(event) => setText(event.target.value)}
      />
      <footer className="flex flex-none items-center gap-1.5 px-3 pb-2.5 pt-1.5 text-[10px] font-bold text-[#a3a3a3]">
        <EyeOff size={11} />
        Not in the recording
      </footer>
    </main>
  );
}
