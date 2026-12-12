/**
 * Style tool › Brand kit: the saved logo as a watermark, the brand colour,
 * and switches that add the kit's intro, outro and name lower third.
 */
import { brandColorChoices, brandKitHasPart } from "../../../shared/brand-kit";
import type { BrandKitPart, BrandKitPatch, BrandKitView } from "../../../shared/brand-kit";
import { RangeControl } from "../controls";
import type { LowerThird, Watermark } from "../types";

const corners: Array<{ id: Watermark["corner"]; label: string; arrow: string }> = [
  { id: "top-left", label: "Top left", arrow: "↖" },
  { id: "top-right", label: "Top right", arrow: "↗" },
  { id: "bottom-left", label: "Bottom left", arrow: "↙" },
  { id: "bottom-right", label: "Bottom right", arrow: "↘" }
];

export function BrandKitSection(props: {
  kit: BrandKitView | null;
  parts: Record<BrandKitPart, boolean>;
  watermark: Watermark | null;
  lowerThird: LowerThird | null;
  onChooseLogo: () => void;
  onSetPart: (part: BrandKitPart, on: boolean) => void;
  onWatermarkChange: (patch: Partial<Watermark>) => void;
  onColorChange: (color: string) => void;
  onLowerThirdChange: (patch: Partial<LowerThird>) => void;
  onKitChange: (patch: BrandKitPatch) => void;
}) {
  const { kit } = props;
  const color = props.lowerThird?.color ?? kit?.color ?? brandColorChoices[0].value;
  const has = (part: BrandKitPart) => (kit ? brandKitHasPart(kit, part) : false);

  return (
    <div className="grid gap-[18px]" data-brand-kit-section>
      <section className="grid gap-2.5">
        <SectionLabel>Logo</SectionLabel>
        <div className="flex items-center gap-3">
          <span className="grid size-[52px] shrink-0 place-items-center overflow-hidden rounded-xl bg-white">
            {kit?.logoUrl ? <img className="size-full object-contain p-1.5" src={kit.logoUrl} alt="" /> : <span className="size-[22px] rounded-md bg-neutral-300" />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-bold text-white">{kit?.logo?.fileName ?? "No logo yet"}</div>
            <div className="text-[11.5px] text-[#8a8a8a]">
              {kit?.logo?.width && kit.logo.height ? `${kit.logo.width} × ${kit.logo.height}` : "PNG with a clear background works best"}
            </div>
          </div>
          <button
            className="inline-flex h-[30px] shrink-0 items-center rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition hover:bg-white/10"
            type="button"
            onClick={props.onChooseLogo}
          >
            {kit?.logo ? "Change" : "Choose"}
          </button>
        </div>
        <SwitchRow
          label="Show as watermark"
          on={props.parts.watermark}
          disabled={!props.parts.watermark && !has("watermark")}
          onChange={(on) => props.onSetPart("watermark", on)}
        />
        {props.watermark ? (
          <>
            <div className="grid min-w-0 gap-2">
              <span className="text-xs font-extrabold text-[#94a3b8]">Corner</span>
              <div className="grid grid-cols-4 gap-1 rounded-lg bg-white/[0.05] p-1" role="radiogroup" aria-label="Watermark corner">
                {corners.map((corner) => {
                  const on = props.watermark?.corner === corner.id;
                  return (
                    <button
                      className={`h-8 min-w-0 rounded-md text-xs font-extrabold transition ${on ? "bg-white/[0.14] text-white" : "text-neutral-400 hover:text-white"}`}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      aria-label={corner.label}
                      key={corner.id}
                      onClick={() => props.onWatermarkChange({ corner: corner.id })}
                    >
                      {corner.arrow}
                    </button>
                  );
                })}
              </div>
            </div>
            <RangeControl label="Opacity" min={10} max={100} step={5} value={props.watermark.opacity} suffix="%" onChange={(opacity) => props.onWatermarkChange({ opacity })} />
            <RangeControl label="Size" min={4} max={40} step={1} value={props.watermark.size} suffix="%" onChange={(size) => props.onWatermarkChange({ size })} />
          </>
        ) : null}
      </section>

      <section className="grid gap-2.5">
        <SectionLabel>Brand colour</SectionLabel>
        <div className="flex items-center gap-2.5 p-0.5">
          {brandColorChoices.map((choice) => {
            const on = choice.value === color;
            return (
              <button
                className="size-6 shrink-0 rounded-full border border-white/20 outline-offset-2"
                type="button"
                aria-label={choice.label}
                aria-pressed={on}
                key={choice.value}
                style={{ background: choice.value, outline: on ? "2px solid #ffffff" : "none" }}
                onClick={() => props.onColorChange(choice.value)}
              />
            );
          })}
        </div>
      </section>

      <section className="grid gap-2.5">
        <SectionLabel>Add to the video</SectionLabel>
        <SwitchRow
          label="Intro clip"
          hint={has("intro") ? kit?.intro?.duration ? `${kit.intro.fileName} · ${Math.round(kit.intro.duration)} s` : kit?.intro?.fileName : "Add an intro clip in Brand kit on the dashboard."}
          on={props.parts.intro}
          disabled={!props.parts.intro && !has("intro")}
          onChange={(on) => props.onSetPart("intro", on)}
        />
        <SwitchRow
          label="Outro clip"
          hint={has("outro") ? kit?.outro?.duration ? `${kit.outro.fileName} · ${Math.round(kit.outro.duration)} s` : kit?.outro?.fileName : "Add an outro clip in Brand kit on the dashboard."}
          on={props.parts.outro}
          disabled={!props.parts.outro && !has("outro")}
          onChange={(on) => props.onSetPart("outro", on)}
        />
        <SwitchRow
          label="Name lower third"
          hint={has("lower_third") ? undefined : "Add your name in Brand kit on the dashboard."}
          on={props.parts.lower_third}
          disabled={!props.parts.lower_third && !has("lower_third")}
          onChange={(on) => props.onSetPart("lower_third", on)}
        />
        {props.lowerThird ? (
          <div className="grid gap-2">
            <TextField label="Name" value={props.lowerThird.name} maxLength={80} onChange={(name) => props.onLowerThirdChange({ name })} />
            <TextField label="Role" value={props.lowerThird.role} maxLength={120} onChange={(role) => props.onLowerThirdChange({ role })} />
          </div>
        ) : null}
      </section>

      <SwitchRow
        label="Use for new projects"
        hint="New projects start with your watermark and name lower third."
        on={kit?.useForNewProjects ?? false}
        disabled={!kit}
        onChange={(useForNewProjects) => props.onKitChange({ useForNewProjects })}
      />
    </div>
  );
}

function SectionLabel(props: { children: string }) {
  return <span className="text-xs font-extrabold uppercase tracking-[0.05em] text-[#62748e]">{props.children}</span>;
}

function SwitchRow(props: { label: string; hint?: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-3">
      <div className="min-w-0">
        <div className={`text-[13px] font-semibold ${props.disabled ? "text-neutral-500" : "text-[#f5f5f5]"}`}>{props.label}</div>
        {props.hint ? <div className="mt-0.5 truncate text-[11.5px] leading-4 text-[#8a8a8a]">{props.hint}</div> : null}
      </div>
      <button
        className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${props.on ? "bg-[#ff4b4b]" : "bg-white/[0.16]"}`}
        type="button"
        role="switch"
        aria-checked={props.on}
        aria-label={props.label}
        disabled={props.disabled}
        onClick={() => props.onChange(!props.on)}
      >
        <span className={`absolute top-0.5 size-[18px] rounded-full bg-white transition-[left] duration-150 ${props.on ? "left-[18px]" : "left-0.5"}`} />
      </button>
    </div>
  );
}

function TextField(props: { label: string; value: string; maxLength: number; onChange: (value: string) => void }) {
  return (
    <label className="flex h-10 min-w-0 items-center gap-3 rounded-xl bg-white/[0.055] px-3 ring-1 ring-inset ring-white/[0.045] focus-within:ring-white/25">
      <span className="w-11 shrink-0 text-xs font-bold text-neutral-400">{props.label}</span>
      <input
        className="min-w-0 flex-1 bg-transparent text-[13px] font-semibold text-white outline-none"
        value={props.value}
        maxLength={props.maxLength}
        aria-label={`Lower third ${props.label.toLowerCase()}`}
        onKeyDown={(event) => event.stopPropagation()}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </label>
  );
}
