/**
 * Layout tool: the picture's layers front to back (clips on Video 2 and up,
 * then the camera and Video 1) and the selected clip's placement.
 */
import { ArrowDownLeft, ArrowDownRight, ArrowUpLeft, ArrowUpRight, Film, ImageIcon, Layers, Trash2, User } from "lucide-react";
import {
  clipSizes,
  getClipCorner,
  type ClipCorner,
  type ClipEntrance,
  type ClipPlacement,
  type ClipShape
} from "../../../shared/editor-domain";
import { SectionLabel, Segmented } from "./CanvasShapeSection";

export type LayerRow = { id: string; name: string; track: number; kind: "video" | "image" };

export type LayersSectionProps = {
  /** Clips on Video 2 and up, front to back. */
  layers: LayerRow[];
  hasCamera: boolean;
  /** The selected clip on Video 2 or up. */
  selected: (LayerRow & { placement: ClipPlacement }) | null;
  /** A clip on Video 1 is selected and can go up a track. */
  mainClipSelected: boolean;
  error: string | null;
  onSelect: (id: string) => void;
  onPlace: (change: {
    corner?: ClipCorner;
    size?: keyof typeof clipSizes;
    shape?: ClipShape;
    border?: boolean;
    entrance?: ClipEntrance;
  }) => void;
  onMoveToMain: () => void;
  onRemove: () => void;
  onRaiseMainClip: () => void;
};

const corners: Array<{ id: ClipCorner; label: string; icon: typeof ArrowUpLeft }> = [
  { id: "top-left", label: "Top left", icon: ArrowUpLeft },
  { id: "top-right", label: "Top right", icon: ArrowUpRight },
  { id: "bottom-left", label: "Bottom left", icon: ArrowDownLeft },
  { id: "bottom-right", label: "Bottom right", icon: ArrowDownRight }
];

function sizeOf(placement: ClipPlacement): keyof typeof clipSizes | "custom" {
  const match = (Object.entries(clipSizes) as Array<[keyof typeof clipSizes, number]>).find(([, width]) => Math.abs(width - placement.width) < 0.5);
  return match ? match[0] : "custom";
}

export function LayersSection(props: LayersSectionProps) {
  const selected = props.selected;
  return (
    <section className="grid gap-3 border-b border-white/[0.06] pb-4" data-layers-section>
      <div className="flex items-center justify-between">
        <SectionLabel>Layers · front to back</SectionLabel>
        <Layers size={14} className="text-[#62748e]" />
      </div>
      <div className="grid gap-1" role="list">
        {props.layers.map((layer) => (
          <button
            className={`flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition ${selected?.id === layer.id ? "border-white/30 bg-white/[0.1]" : "border-white/[0.06] hover:bg-white/[0.05]"}`}
            type="button"
            role="listitem"
            data-layer={layer.id}
            key={layer.id}
            onClick={() => props.onSelect(layer.id)}
          >
            {layer.kind === "image" ? <ImageIcon size={14} className="shrink-0 text-neutral-400" /> : <Film size={14} className="shrink-0 text-neutral-400" />}
            <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-white">{layer.name}</span>
            <span className="shrink-0 text-[11px] text-neutral-500">Video {layer.track}</span>
          </button>
        ))}
        {props.hasCamera ? (
          <div className="flex items-center gap-2 rounded-lg border border-white/[0.06] px-2.5 py-1.5" role="listitem">
            <User size={14} className="shrink-0 text-neutral-500" />
            <span className="flex-1 text-[12.5px] font-semibold text-neutral-300">Camera</span>
            <span className="text-[11px] text-neutral-500">Placed by Layout</span>
          </div>
        ) : null}
        <div className="flex items-center gap-2 rounded-lg border border-white/[0.06] px-2.5 py-1.5" role="listitem">
          <Film size={14} className="shrink-0 text-neutral-500" />
          <span className="flex-1 text-[12.5px] font-semibold text-neutral-300">Main video</span>
          <span className="text-[11px] text-neutral-500">Video 1</span>
        </div>
      </div>
      {props.layers.length === 0 ? (
        <p className="m-0 text-[11.5px] leading-4 text-[#8a8a8a]">
          Drag a video or image from Media above Video 1 on the timeline to add a layer: picture-in-picture, a logo in the corner, two videos side by side.
        </p>
      ) : null}
      {props.mainClipSelected && !selected ? (
        <button
          className="h-8 rounded-lg border border-white/10 bg-white/[0.06] text-xs font-bold text-white transition hover:bg-white/10"
          type="button"
          data-layer-raise
          onClick={props.onRaiseMainClip}
        >
          Move the selected clip to Video 2
        </button>
      ) : null}

      {selected ? (
        <div className="grid gap-2.5 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3" data-layer-selected={selected.id}>
          <div className="truncate text-[12.5px] font-bold text-white">Selected · {selected.name}</div>
          <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2">
            <span className="text-xs font-semibold text-neutral-400">Corner</span>
            <div className="flex gap-1" role="radiogroup" aria-label="Corner">
              {corners.map((corner) => {
                const Icon = corner.icon;
                const current = getClipCorner(selected.placement) === corner.id;
                return (
                  <button
                    className={`grid size-8 place-items-center rounded-md transition ${current ? "bg-white/[0.16] text-white" : "bg-white/[0.05] text-neutral-400 hover:text-white"}`}
                    type="button"
                    role="radio"
                    aria-checked={current}
                    aria-label={corner.label}
                    data-layer-corner={corner.id}
                    key={corner.id}
                    onClick={() => props.onPlace({ corner: corner.id })}
                  >
                    <Icon size={14} />
                  </button>
                );
              })}
            </div>
            <span className="text-xs font-semibold text-neutral-400">Size</span>
            <Segmented
              label="Size"
              value={sizeOf(selected.placement)}
              data="layer-size"
              options={[{ id: "small", label: "Small" }, { id: "medium", label: "Medium" }, { id: "large", label: "Large" }]}
              onChange={(size) => size !== "custom" && props.onPlace({ size })}
            />
            <span className="text-xs font-semibold text-neutral-400">Shape</span>
            <Segmented
              label="Shape"
              value={selected.placement.shape}
              data="layer-shape"
              options={[{ id: "square", label: "Square" }, { id: "rounded", label: "Rounded" }, { id: "circle", label: "Circle" }]}
              onChange={(shape) => props.onPlace({ shape })}
            />
            <span className="text-xs font-semibold text-neutral-400">Comes in</span>
            <Segmented
              label="Comes in"
              value={selected.placement.entrance}
              data="layer-entrance"
              options={[{ id: "cut", label: "Cut" }, { id: "slide", label: "Slide" }, { id: "grow", label: "Grow" }]}
              onChange={(entrance) => props.onPlace({ entrance })}
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] font-semibold text-white">White border</span>
            <button
              className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors ${selected.placement.border ? "bg-[#ff4b4b]" : "bg-white/[0.16]"}`}
              type="button"
              role="switch"
              aria-checked={selected.placement.border}
              aria-label="White border"
              data-layer-border
              onClick={() => props.onPlace({ border: !selected.placement.border })}
            >
              <span className={`absolute top-0.5 size-[18px] rounded-full bg-white transition-[left] duration-150 ${selected.placement.border ? "left-[18px]" : "left-0.5"}`} />
            </button>
          </div>
          <p className="m-0 text-[11.5px] leading-4 text-[#8a8a8a]">
            Drag it in the preview to move it. {selected.kind === "image" ? "Images stay for as long as their clip." : "Its sound isn't used."}
          </p>
          <div className="flex gap-2">
            <button
              className="h-8 flex-1 rounded-lg border border-white/10 text-xs font-bold text-white transition hover:bg-white/10"
              type="button"
              onClick={props.onMoveToMain}
            >
              Move to Video 1
            </button>
            <button
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 px-3 text-xs font-bold text-white transition hover:bg-white/10"
              type="button"
              data-layer-remove
              onClick={props.onRemove}
            >
              <Trash2 size={13} /> Remove
            </button>
          </div>
        </div>
      ) : null}
      {props.error ? <p className="m-0 text-[12px] leading-[18px] text-[#ff8a8a]" role="alert">{props.error}</p> : null}
    </section>
  );
}
