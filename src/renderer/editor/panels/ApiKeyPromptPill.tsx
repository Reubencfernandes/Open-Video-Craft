/** Setup action shared by every missing API-key state in the editor. */
import { KeyRound } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "../../classNames";

export function ApiKeyPromptPill(props: {
  children: ReactNode;
  className?: string;
  onClick: () => void;
  provider?: "gemini" | "cohere";
}) {
  return (
    <button
      className={cx(
        "inline-flex min-h-9 w-fit max-w-full items-center justify-center justify-self-center self-center gap-2 rounded-full bg-white/[0.07] px-3.5 py-1.5 text-xs font-semibold leading-4 text-neutral-100 shadow-[inset_0_0_0_1px_rgb(255_255_255_/_0.1)] transition-colors duration-200 hover:bg-white/[0.11] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white",
        props.className
      )}
      type="button"
      onClick={props.onClick}
      data-api-key-prompt
      data-api-key-provider={props.provider ?? "gemini"}
    >
      <KeyRound className="shrink-0 text-neutral-300" size={13} />
      <span className="min-w-0 text-center">{props.children}</span>
    </button>
  );
}
