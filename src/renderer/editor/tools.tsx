/**
 * The left-rail tool catalog (order, labels, icons, rail artwork).
 */
import {
  AudioLines,
  Blend,
  Bookmark,
  EyeOff,
  FolderOpen,
  LayoutTemplate,
  Layers3,
  Diamond,
  MousePointer2,
  Music2,
  Pilcrow,
  Scissors,
  Sparkles,
  Type,
  ZoomIn
} from "lucide-react";
import type { ReactNode } from "react";
import { SpeedIcon } from "./SpeedIcon";
import type { EditorTool } from "./types";

/**
 * The tools in the left rail, in display order.
 */
export const editorTools: Array<{
  id: EditorTool;
  label: string;
  icon: ReactNode;
}> = [
  { id: "media", label: "Media", icon: <FolderOpen size={19} /> },
  { id: "layout", label: "Layout", icon: <LayoutTemplate size={22} /> },
  { id: "style", label: "Style", icon: <Layers3 size={22} /> },
  { id: "transitions", label: "Transitions", icon: <Blend size={22} /> },
  { id: "subtitles", label: "Subtitles", icon: <Type size={22} /> },
  { id: "text", label: "Text", icon: <Pilcrow size={22} /> },
  { id: "animate", label: "Animate", icon: <Diamond size={21} /> },
  { id: "zoom", label: "Zoom", icon: <ZoomIn size={22} /> },
  { id: "cursor", label: "Cursor", icon: <MousePointer2 size={21} /> },
  { id: "speed", label: "Speed", icon: <SpeedIcon size={22} /> },
  { id: "markers", label: "Markers", icon: <Bookmark size={22} /> },
  { id: "hide", label: "Hide", icon: <EyeOff size={22} /> },
  { id: "cleanup", label: "Clean up", icon: <Scissors size={22} /> },
  { id: "audio", label: "Audio", icon: <Music2 size={22} /> },
  { id: "music", label: "Music AI", icon: <AudioLines size={22} /> },
  { id: "assistant", label: "AI", icon: <Sparkles size={22} /> }
];
