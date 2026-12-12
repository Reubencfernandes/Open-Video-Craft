/** The brand kit's watermark and lower third, drawn over the preview frame. */
import type { CSSProperties } from "react";
import type { LowerThird, Watermark } from "./types";

const fontStacks: Record<NonNullable<LowerThird["fontFamily"]>, string> = {
  sans: "Inter, ui-sans-serif, system-ui, sans-serif",
  rounded: "'SF Pro Rounded', 'Arial Rounded MT Bold', ui-rounded, system-ui, sans-serif",
  serif: "'Iowan Old Style', 'Palatino Linotype', Georgia, serif",
  mono: "'SFMono-Regular', Consolas, 'Liberation Mono', monospace"
};

/** Same placement as the export: size is a share of the width, 3% from the edges. */
export function WatermarkLayer(props: { watermark: Watermark | null; url: string | null }) {
  if (!props.watermark || !props.url) return null;
  const { corner, opacity, size } = props.watermark;
  const style: CSSProperties = {
    width: `${size}%`,
    opacity: opacity / 100,
    [corner.startsWith("top") ? "top" : "bottom"]: "3cqw",
    [corner.endsWith("left") ? "left" : "right"]: "3%"
  };
  return (
    <img
      className="pointer-events-none absolute z-[7] h-auto select-none"
      data-preview-watermark={corner}
      src={props.url}
      alt=""
      draggable={false}
      style={style}
    />
  );
}

/** Sizes follow the frame height, matching createLowerThirdFilters in the export. */
export function LowerThirdLayer(props: { lowerThird: LowerThird | null; currentTime: number }) {
  const card = props.lowerThird;
  if (!card || props.currentTime < card.start || props.currentTime > card.end) return null;
  return (
    <div
      className="pointer-events-none absolute z-[7] flex items-stretch"
      data-preview-lower-third
      style={{ left: "3%", bottom: "8%", fontFamily: fontStacks[card.fontFamily ?? "sans"] }}
    >
      <span style={{ width: "0.75cqh", background: card.color }} />
      <div className="whitespace-nowrap text-left" style={{ padding: "1.4cqh 2.2cqh", background: "rgb(10 10 12 / 0.88)" }}>
        <div className="font-extrabold leading-[1.2] text-white" style={{ fontSize: "4.4cqh" }}>{card.name}</div>
        {card.role.trim() ? (
          <div className="leading-[1.2] text-[#d4d4d4]" style={{ fontSize: "3.1cqh", marginTop: "0.6cqh" }}>{card.role}</div>
        ) : null}
      </div>
    </div>
  );
}
