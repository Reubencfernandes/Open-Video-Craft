import { Plus } from "lucide-react";
import { BubbleActionButton } from "../BubbleActionButton";

/** Primary Home action: the flat red New Project button (icon-only when narrow). */
export function NewProjectButton(props: {
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <BubbleActionButton
      aria-label="New Project"
      className="size-10 shrink-0 rounded-xl text-sm font-bold tracking-[-0.01em] md:mt-3 md:size-11 xl:h-11 xl:w-full"
      data-new-project-button
      title="New Project"
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <Plus size={16} strokeWidth={2.5} />
      <span className="hidden xl:inline">New Project</span>
    </BubbleActionButton>
  );
}
