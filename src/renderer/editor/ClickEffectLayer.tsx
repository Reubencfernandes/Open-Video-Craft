/**
 * The Cursor tool's click effect over the preview: a ripple or ring at each
 * recorded click for half a second, placed on the screen picture like hidden
 * areas are, so it moves with zoom. The export draws the same effect.
 */
import type { CSSProperties } from "react";
import { clickEffectSeconds, type ClickEffect } from "../../shared/editor-domain";

export function ClickEffectLayer(props: {
  clicks: Array<{ time: number; x: number; y: number }>;
  effect: ClickEffect;
  color: string;
  currentTime: number;
  screenStyle: CSSProperties;
}) {
  if (props.effect === "off") return null;
  const showing = props.clicks.filter((click) => props.currentTime >= click.time && props.currentTime < click.time + clickEffectSeconds);
  if (showing.length === 0) return null;
  return (
    <div
      className="pointer-events-none absolute z-[6]"
      data-click-effect-layer
      style={{ ...props.screenStyle, clipPath: undefined, overflow: "hidden", background: "transparent", boxShadow: "none", containerType: "size" }}
    >
      {showing.map((click) => {
        const progress = (props.currentTime - click.time) / clickEffectSeconds;
        const eased = 1 - (1 - progress) * (1 - progress);
        // Matches the export's size: radius 3.5 % of the frame height.
        const radius = (props.effect === "ripple" ? 0.35 + 0.85 * eased : 0.55 + 0.6 * eased) * 3.5;
        return (
          <span
            className="absolute rounded-full"
            data-click-at={click.time.toFixed(2)}
            key={`${click.time}-${click.x}-${click.y}`}
            style={{
              left: `${click.x}%`,
              top: `${click.y}%`,
              height: `${radius * 2}cqh`,
              aspectRatio: "1",
              transform: "translate(-50%, -50%)",
              opacity: 1 - progress,
              border: `max(2px, 0.45cqh) solid ${props.color}`,
              background: props.effect === "ripple" ? `${props.color}59` : "transparent"
            }}
          />
        );
      })}
    </div>
  );
}
