/** "Export finished" card from the Export board: what was written, and a way to find it. */
import { CircleCheck, FolderOpen, X } from "lucide-react";
import { formatBytes } from "./utils";
import type { FinishedExport } from "./useEditorExport";

export function describeFinishedExport(finished: FinishedExport): string {
  const name = finished.path.split(/[\\/]/).pop() ?? finished.path;
  return [
    name,
    formatBytes(finished.bytesWritten),
    finished.subtitlesBurnedIn ? "subtitles burned in" : null,
    finished.thumbnailPath ? "thumbnail saved" : null,
    finished.chaptersPath ? "chapters saved" : null,
    finished.alsoSaved?.length
      ? `also ${finished.alsoSaved.map((file) => file.split(/[\\/]/).pop() ?? file).join(", ")}`
      : null
  ].filter(Boolean).join(" · ");
}

export function ExportFinishedCard(props: {
  finished: FinishedExport;
  onReveal: () => void;
  onDismiss: () => void;
}) {
  return (
    <section
      className="notification-surface fixed bottom-4 right-4 z-[70] flex w-[min(32rem,calc(100vw-2rem))] items-center gap-3.5 rounded-2xl px-[18px] py-4 text-white"
      role="status"
      aria-live="polite"
      data-export-finished
    >
      <CircleCheck className="shrink-0 text-[#22C55E]" size={22} strokeWidth={2.2} />
      <div className="min-w-0 flex-1">
        <div className="text-[14.5px] font-semibold">Export finished</div>
        <div className="mt-1 text-[12.5px] leading-[18px] text-[#a3a3a3] [overflow-wrap:anywhere]" data-selectable="true">
          {describeFinishedExport(props.finished)}
        </div>
      </div>
      <button
        className="inline-flex h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-white px-3 text-[12.5px] font-extrabold text-black transition-colors hover:bg-neutral-200"
        type="button"
        onClick={props.onReveal}
      >
        <FolderOpen size={14} />
        Show in folder
      </button>
      <button
        className="grid size-7 shrink-0 place-items-center rounded-lg text-[#a3a3a3] transition-colors hover:bg-white/[0.07] hover:text-white"
        type="button"
        aria-label="Dismiss notification"
        onClick={props.onDismiss}
      >
        <X size={16} />
      </button>
    </section>
  );
}
