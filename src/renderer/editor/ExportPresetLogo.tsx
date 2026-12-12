/**
 * Marks for the export presets: the real YouTube, Instagram Reels and Slack
 * logos, and plain icons for Email and Custom, matching the Export board.
 */
import { useId } from "react";
import type { ExportPresetId } from "./export-settings";

export function ExportPresetLogo(props: { preset: ExportPresetId; size?: number }) {
  const size = props.size ?? 22;
  const gradientId = `ovc-ig-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const common = { width: size, height: size, viewBox: "0 0 24 24", "aria-hidden": true, className: "block flex-none" } as const;

  switch (props.preset) {
    case "youtube":
      return (
        <svg {...common} data-preset-logo="youtube">
          <path fill="#FF0000" d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814z" />
          <path fill="#FFFFFF" d="M9.545 15.568V8.432L15.818 12z" />
        </svg>
      );
    case "reels":
      return (
        <svg {...common} data-preset-logo="reels">
          <defs>
            <radialGradient id={gradientId} cx="0.28" cy="1.05" r="1.25">
              <stop offset="0" stopColor="#FFDD55" />
              <stop offset="0.12" stopColor="#FFDD55" />
              <stop offset="0.45" stopColor="#FF543E" />
              <stop offset="0.72" stopColor="#C837AB" />
              <stop offset="1" stopColor="#6A3FE0" />
            </radialGradient>
          </defs>
          <rect width="24" height="24" rx="6.5" fill={`url(#${gradientId})`} />
          <g fill="none" stroke="#FFFFFF" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <rect x="5" y="5" width="14" height="14" rx="3.6" />
            <path d="M5.2 9.4h13.6M9.1 5.3l2.2 4M13.5 5.3l2.2 4" />
          </g>
          <path fill="#FFFFFF" d="M10.4 11.9v4.4a.5.5 0 0 0 .76.43l3.6-2.2a.5.5 0 0 0 0-.86l-3.6-2.2a.5.5 0 0 0-.76.43z" />
        </svg>
      );
    case "slack":
      return (
        <svg {...common} data-preset-logo="slack">
          <path fill="#E01E5A" d="M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52zM6.313 15.165a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313z" />
          <path fill="#36C5F0" d="M8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834zM8.834 6.313a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312z" />
          <path fill="#2EB67D" d="M18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834zM17.688 8.834a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312z" />
          <path fill="#ECB22E" d="M15.165 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52zM15.165 17.688a2.527 2.527 0 0 1-2.52-2.523 2.526 2.526 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313z" />
        </svg>
      );
    case "email":
      return (
        <svg {...common} data-preset-logo="email">
          <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="2" y="4.5" width="20" height="15" rx="2.5" />
            <path d="m3 7 7.9 5.6a2 2 0 0 0 2.2 0L21 7" />
          </g>
        </svg>
      );
    case "custom":
      return (
        <svg {...common} data-preset-logo="custom">
          <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" />
            <circle cx="15" cy="6" r="2" />
            <circle cx="9" cy="12" r="2" />
            <circle cx="17" cy="18" r="2" />
          </g>
        </svg>
      );
  }
}
