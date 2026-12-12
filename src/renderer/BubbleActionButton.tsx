/**
 * Shared primary action used for creation actions (New Project and friends).
 * Flat brand red with no border, glow or shadow: lighter on hover, darker when
 * pressed, and a white ring on keyboard focus.
 */
import type { ButtonHTMLAttributes } from "react";

export function BubbleActionButton({
  children,
  className = "",
  type = "button",
  ...buttonProps
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...buttonProps}
      className={`primary-action-button relative inline-flex items-center justify-center gap-2 border-0 text-white outline-none disabled:pointer-events-none disabled:opacity-45 ${className}`}
      data-bubble-action-button
      type={type}
    >
      {children}
    </button>
  );
}
