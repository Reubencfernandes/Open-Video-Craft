/**
 * Dashboard › Brand kit: set the logo, colour, font, intro and outro clips
 * and lower-third text once; any project's Style tool can then add them.
 */
import { Film, ImageIcon, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { brandColorChoices, brandFontLabels } from "../../shared/brand-kit";
import type { BrandKitFile, BrandKitFileKind, BrandKitView } from "../../shared/brand-kit";
import type { TextFontFamily } from "../../shared/editor-domain";
import { useBrandKit } from "../editor/useBrandKit";
import { useModalDialog } from "../useModalDialog";

const fonts: TextFontFamily[] = ["sans", "rounded", "serif", "mono"];
const hexColor = /^#[0-9a-f]{6}$/i;

export function BrandKitDialog(props: { open: boolean; onClose: () => void }) {
  const dialogRef = useModalDialog<HTMLElement>({ open: props.open, onClose: props.onClose });
  const brandKit = useBrandKit();
  const { kit } = brandKit;

  useEffect(() => {
    if (props.open) void brandKit.refresh();
  }, [props.open]);

  if (!props.open) return null;

  return (
    <div
      className="fixed inset-0 z-[65] grid place-items-center bg-black/70 p-4 backdrop-blur-md"
      role="presentation"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) props.onClose();
      }}
    >
      <section
        className="relative flex max-h-[calc(100dvh-2rem)] w-[min(40rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-[1.65rem] bg-[#101012] text-white shadow-[inset_0_0_0_1px_rgb(255_255_255_/_0.08)] outline-none"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="brand-kit-title"
        data-brand-kit-dialog
      >
        <header className="flex shrink-0 items-start justify-between gap-4 px-6 pb-4 pt-6">
          <div>
            <h2 id="brand-kit-title" className="m-0 text-lg font-bold tracking-[-0.01em]">Brand kit</h2>
            <p className="m-0 mt-1 text-[13px] text-[#a3a3a3]">Set it up once. Any project can add it from the Style tool.</p>
          </div>
          <button
            className="grid size-8 shrink-0 place-items-center rounded-lg text-white/70 transition hover:bg-white/10 hover:text-white"
            type="button"
            aria-label="Close brand kit"
            onClick={props.onClose}
          >
            <X size={16} />
          </button>
        </header>

        {kit ? (
          <div className="grid min-h-0 gap-6 overflow-y-auto px-6 pb-6">
            <Section label="Brand">
              <TextInput label="Name" value={kit.name} placeholder="Your brand or channel" maxLength={80} onCommit={(name) => brandKit.update({ name })} />
              <div className="grid grid-cols-4 gap-1 rounded-lg bg-white/[0.05] p-1" role="radiogroup" aria-label="Font">
                {fonts.map((font) => (
                  <button
                    className={`h-8 rounded-md text-xs font-bold transition ${kit.font === font ? "bg-white/[0.14] text-white" : "text-neutral-400 hover:text-white"}`}
                    type="button"
                    role="radio"
                    aria-checked={kit.font === font}
                    key={font}
                    onClick={() => void brandKit.update({ font })}
                  >
                    {brandFontLabels[font]}
                  </button>
                ))}
              </div>
            </Section>

            <Section label="Logo">
              <div className="flex items-center gap-3">
                <span className="grid size-[52px] shrink-0 place-items-center overflow-hidden rounded-xl bg-white">
                  {kit.logoUrl ? <img className="size-full object-contain p-1.5" src={kit.logoUrl} alt="" /> : <ImageIcon className="text-neutral-400" size={20} />}
                </span>
                <FileSummary file={kit.logo} empty="PNG with a clear background works best" detail={kit.logo?.width && kit.logo.height ? `${kit.logo.width} × ${kit.logo.height}` : null} />
                <FileButtons kind="logo" file={kit.logo} onChoose={brandKit.chooseFile} onClear={brandKit.clearFile} />
              </div>
            </Section>

            <Section label="Brand colour">
              <ColorPicker value={kit.color} onChange={(color) => void brandKit.update({ color })} />
            </Section>

            <Section label="Intro and outro">
              <div className="grid grid-cols-2 gap-3">
                <ClipCard kind="intro" label="Intro" kit={kit} onChoose={brandKit.chooseFile} onClear={brandKit.clearFile} />
                <ClipCard kind="outro" label="Outro" kit={kit} onChoose={brandKit.chooseFile} onClear={brandKit.clearFile} />
              </div>
            </Section>

            <Section label="Name lower third">
              <TextInput label="Name" value={kit.lowerThird.name} placeholder="Jordan Lee" maxLength={80} onCommit={(name) => brandKit.update({ lowerThird: { name } })} />
              <TextInput label="Role" value={kit.lowerThird.role} placeholder="Developer advocate" maxLength={120} onCommit={(role) => brandKit.update({ lowerThird: { role } })} />
              {kit.lowerThird.name.trim() ? (
                <div className="rounded-xl bg-[#141416] p-4">
                  <div className="flex items-stretch">
                    <span className="w-[5px]" style={{ background: kit.color }} />
                    <div className="bg-[#1c1c1f] px-3.5 py-2">
                      <div className="text-[15px] font-extrabold">{kit.lowerThird.name}</div>
                      {kit.lowerThird.role.trim() ? <div className="text-xs text-[#a3a3a3]">{kit.lowerThird.role}</div> : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </Section>

            <div className="flex min-h-8 items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-[#f5f5f5]">Use for new projects</div>
                <div className="mt-0.5 text-[11.5px] leading-4 text-[#8a8a8a]">New projects start with your watermark and name lower third.</div>
              </div>
              <button
                className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors ${kit.useForNewProjects ? "bg-[#ff4b4b]" : "bg-white/[0.16]"}`}
                type="button"
                role="switch"
                aria-checked={kit.useForNewProjects}
                aria-label="Use for new projects"
                onClick={() => void brandKit.update({ useForNewProjects: !kit.useForNewProjects })}
              >
                <span className={`absolute top-0.5 size-[18px] rounded-full bg-white transition-[left] duration-150 ${kit.useForNewProjects ? "left-[18px]" : "left-0.5"}`} />
              </button>
            </div>

            {brandKit.error ? <p className="m-0 text-[12.5px] text-[#ff6b6b]" role="alert">{brandKit.error}</p> : null}
          </div>
        ) : (
          <p className="m-0 px-6 pb-6 text-[13px] text-[#a3a3a3]">Loading…</p>
        )}
      </section>
    </div>
  );
}

function Section(props: { label: string; children: ReactNode }) {
  return (
    <section className="grid gap-2.5">
      <span className="text-xs font-extrabold uppercase tracking-[0.05em] text-[#62748e]">{props.label}</span>
      {props.children}
    </section>
  );
}

function FileSummary(props: { file: BrandKitFile | null; empty: string; detail: string | null }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="truncate text-[13px] font-bold">{props.file?.fileName ?? "None yet"}</div>
      <div className="truncate text-[11.5px] text-[#8a8a8a]">{props.file ? props.detail ?? "" : props.empty}</div>
    </div>
  );
}

function FileButtons(props: {
  kind: BrandKitFileKind;
  file: BrandKitFile | null;
  onChoose: (kind: BrandKitFileKind) => Promise<void>;
  onClear: (kind: BrandKitFileKind) => Promise<void>;
}) {
  const buttonClassName = "inline-flex h-[30px] shrink-0 items-center rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition hover:bg-white/10";
  return (
    <div className="flex shrink-0 gap-1.5">
      <button className={buttonClassName} type="button" onClick={() => void props.onChoose(props.kind)}>
        {props.file ? "Change" : "Choose"}
      </button>
      {props.file ? (
        <button className={buttonClassName} type="button" aria-label={`Remove ${props.kind}`} onClick={() => void props.onClear(props.kind)}>
          Remove
        </button>
      ) : null}
    </div>
  );
}

function ClipCard(props: {
  kind: "intro" | "outro";
  label: string;
  kit: BrandKitView;
  onChoose: (kind: BrandKitFileKind) => Promise<void>;
  onClear: (kind: BrandKitFileKind) => Promise<void>;
}) {
  const file = props.kit[props.kind];
  return (
    <div className="grid min-w-0 gap-2">
      <div className="grid aspect-video place-content-center justify-items-center gap-1 rounded-md text-center" style={{ background: file ? props.kit.color : "rgb(255 255 255 / 0.05)" }}>
        {file ? (
          <>
            <Film size={18} />
            <span className="max-w-[12rem] truncate px-2 text-[11px] font-semibold text-white/85">{file.fileName}</span>
          </>
        ) : (
          <span className="text-[11.5px] text-[#8a8a8a]">No {props.label.toLowerCase()} clip</span>
        )}
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[11.5px] font-semibold text-[#d4d4d4]">
          {props.label}{file?.duration ? ` · ${Math.round(file.duration)} s` : ""}
        </span>
        <FileButtons kind={props.kind} file={file} onChoose={props.onChoose} onClear={props.onClear} />
      </div>
    </div>
  );
}

function ColorPicker(props: { value: string; onChange: (color: string) => void }) {
  const [draft, setDraft] = useState(props.value);
  useEffect(() => setDraft(props.value), [props.value]);
  return (
    <div className="flex items-center gap-2.5 p-0.5">
      {brandColorChoices.map((choice) => (
        <button
          className="size-6 shrink-0 rounded-full border border-white/20 outline-offset-2"
          type="button"
          aria-label={choice.label}
          aria-pressed={choice.value === props.value}
          key={choice.value}
          style={{ background: choice.value, outline: choice.value === props.value ? "2px solid #ffffff" : "none" }}
          onClick={() => props.onChange(choice.value)}
        />
      ))}
      <input
        className="ml-2 h-8 w-24 rounded-lg bg-white/[0.055] px-2.5 font-mono text-xs text-white outline-none ring-1 ring-inset ring-white/[0.06] focus:ring-white/25"
        value={draft}
        aria-label="Brand colour hex"
        spellCheck={false}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => (hexColor.test(draft) ? props.onChange(draft.toLowerCase()) : setDraft(props.value))}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") setDraft(props.value);
        }}
      />
    </div>
  );
}

function TextInput(props: { label: string; value: string; placeholder: string; maxLength: number; onCommit: (value: string) => Promise<void> }) {
  const [draft, setDraft] = useState(props.value);
  useEffect(() => setDraft(props.value), [props.value]);
  return (
    <label className="flex h-10 min-w-0 items-center gap-3 rounded-xl bg-white/[0.055] px-3 ring-1 ring-inset ring-white/[0.045] focus-within:ring-white/25">
      <span className="w-11 shrink-0 text-xs font-bold text-neutral-400">{props.label}</span>
      <input
        className="min-w-0 flex-1 bg-transparent text-[13px] font-semibold text-white outline-none placeholder:text-neutral-600"
        value={draft}
        placeholder={props.placeholder}
        maxLength={props.maxLength}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft !== props.value) void props.onCommit(draft);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
    </label>
  );
}
