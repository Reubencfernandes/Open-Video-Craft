/** Single source for the homepage changelog dialog and release badge. */
import heroImageUrl from "../assets/release-1.0.0-hero.jpg";

export const latestRelease = {
  version: "1.0.8",
  title: "Exports that match your preview",
  releasedAt: "December 12, 2026",
  summary:
    "A redesigned editor whose exports now include the background, screen frame, and camera, plus vertical versions, cursor effects, keyframes, more video tracks, and new cleanup tools.",
  heroImageUrl,
  changes: [
    "Exports look like the preview: background, rounded screen frame, and the camera in its layout, kept in sync with zooms.",
    "Make vertical, square, and portrait versions that follow the action, and export several shapes at once.",
    "Highlight clicks and keyboard shortcuts, zoom in on clicks, and animate the camera and text with keyframes.",
    "Put clips and images on extra video tracks, add arrows and steps, blur private info, and apply your brand kit.",
    "Remove pauses and filler words, edit by transcript, clean up the audio, and translate subtitles."
  ]
} as const;
