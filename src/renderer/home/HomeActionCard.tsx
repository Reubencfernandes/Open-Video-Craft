/** Reusable launcher card for one primary create/open workflow. */
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";

export function HomeActionCard(props: {
  icon: ReactNode;
  title: string;
  description: string;
  actionLabel: string;
  disabled: boolean;
  onAction: () => void;
}) {
  return (
    <button
      className="group flex min-h-28 min-w-0 items-center gap-3 rounded-2xl bg-[#19191c] p-4 text-left transition-[background-color,transform] duration-200 hover:-translate-y-0.5 hover:bg-[#1e1e22] disabled:cursor-not-allowed disabled:opacity-45"
      type="button"
      disabled={props.disabled}
      onClick={props.onAction}
      data-home-action-card
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[linear-gradient(145deg,#631414,#c81e1e)] text-red-100">
        {props.icon}
      </span>
      <span className="min-w-0 flex-1">
        <strong className="block truncate text-sm font-semibold text-white">{props.title}</strong>
        <span className="mt-1 block text-[0.69rem] leading-4 text-neutral-400">{props.description}</span>
        <span className="mt-2 block text-[0.62rem] font-semibold text-[#ff6b6b] transition-colors group-hover:text-white">
          {props.actionLabel}
        </span>
      </span>
      <ArrowUpRight className="shrink-0 text-neutral-400 transition-[color,transform] group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-white" size={15} />
    </button>
  );
}
