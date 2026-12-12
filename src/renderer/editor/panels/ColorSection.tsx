/** Style tool › Colour: looks, five sliders, Auto fix, LUTs and a before / after split. */
import { FileUp, LoaderCircle, RotateCcw, Wand2 } from "lucide-react";
import { applyColorStages, colorLooks, colorSliders, getColorLookId, getColorStages } from "../../../shared/editor-domain";
import type { ColorLookId, ColorSlider } from "../../../shared/editor-domain";
import { RangeControl } from "../controls";
import type { ColorLut, ColorSettings } from "../types";

const sliderLabels: Record<ColorSlider, string> = {
  brightness: "Brightness",
  contrast: "Contrast",
  saturation: "Saturation",
  temperature: "Temperature",
  vignette: "Vignette"
};

/** Skin, sky and leaves: a tile shows what a look does to them. */
const swatchColors: Array<[number, number, number]> = [[0.86, 0.62, 0.48], [0.38, 0.58, 0.82], [0.32, 0.6, 0.34]];

export function ColorSection(props: {
  scope: "clip" | "video";
  /** A video clip is selected or under the playhead. */
  clipAvailable: boolean;
  clipHasOwnColor: boolean;
  settings: ColorSettings;
  luts: ColorLut[];
  compare: boolean;
  busy: "lut" | "auto" | null;
  error: string | null;
  onScope: (scope: "clip" | "video") => void;
  onChange: (patch: Partial<ColorSettings>) => void;
  onLook: (look: ColorLookId) => void;
  onImportLut: () => void;
  onAutoFix: () => void;
  onCompare: (on: boolean) => void;
  onReset: () => void;
}) {
  const lookId = getColorLookId(props.settings);
  return (
    <section className="grid gap-3" data-color-section>
      <span className="truncate text-xs font-extrabold uppercase tracking-[0.05em] text-[#62748e]">Colour</span>
      <div className="grid grid-cols-[auto_1fr] items-center gap-3">
        <span className="text-[12.5px] font-semibold text-[#a3a3a3]">Apply to</span>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-white/[0.05] p-1" role="radiogroup" aria-label="Apply colour to">
          {(["clip", "video"] as const).map((scope) => (
            <button
              className={`h-7 min-w-0 rounded-md text-xs font-extrabold transition disabled:cursor-not-allowed disabled:opacity-40 ${props.scope === scope ? "bg-white/[0.14] text-white" : "text-neutral-400 hover:enabled:text-white"}`}
              type="button"
              role="radio"
              aria-checked={props.scope === scope}
              key={scope}
              disabled={scope === "clip" && !props.clipAvailable}
              data-color-scope={scope}
              onClick={() => props.onScope(scope)}
            >
              {scope === "clip" ? "This clip" : "Whole video"}
            </button>
          ))}
        </div>
      </div>
      <p className="m-0 -mt-1 text-[11.5px] leading-4 text-[#8a8a8a]">
        {props.scope === "clip"
          ? props.clipHasOwnColor ? "This clip has its own colour." : "This clip follows the whole video until you change it."
          : "Every video clip without its own colour."}
      </p>

      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Look">
        {colorLooks.map((look) => (
          <LookTile
            key={look.id}
            label={look.label}
            selected={lookId === look.id && !props.settings.lut}
            swatch={swatchFor(look.settings)}
            onClick={() => props.onLook(look.id)}
            data={look.id}
          />
        ))}
        {props.luts.map((lut) => (
          <LookTile
            key={lut.id}
            label={lut.name}
            detail={`${lut.size} pt`}
            selected={props.settings.lut === lut.id}
            swatch="repeating-linear-gradient(135deg, #3f3f46 0 6px, #52525b 6px 12px)"
            onClick={() => props.onChange({ lut: props.settings.lut === lut.id ? null : lut.id })}
            data={lut.id}
          />
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          className="inline-flex h-[34px] items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition hover:bg-white/10 disabled:opacity-50"
          type="button"
          title="Fixes a dark or blue-tinted picture: brightness and white balance only"
          disabled={props.busy !== null}
          data-color-auto-fix
          onClick={props.onAutoFix}
        >
          {props.busy === "auto" ? <LoaderCircle className="animate-spin" size={14} /> : <Wand2 size={14} />} Auto fix
        </button>
        <button
          className="inline-flex h-[34px] items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition hover:bg-white/10 disabled:opacity-50"
          type="button"
          title="Import a .cube LUT; it shows up next to the looks"
          disabled={props.busy !== null}
          data-color-import-lut
          onClick={props.onImportLut}
        >
          {props.busy === "lut" ? <LoaderCircle className="animate-spin" size={14} /> : <FileUp size={14} />} Add .cube LUT
        </button>
      </div>
      {props.error ? <p className="m-0 text-[11.5px] leading-4 text-[#fca5a5]" role="alert">{props.error}</p> : null}

      <span className="mt-1 truncate text-xs font-extrabold uppercase tracking-[0.05em] text-[#62748e]">Adjust</span>
      {colorSliders.map((key) => (
        <RangeControl
          key={key}
          label={sliderLabels[key]}
          min={key === "vignette" ? 0 : -100}
          max={100}
          step={1}
          value={props.settings[key]}
          formatValue={(value) => (value > 0 && key !== "vignette" ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : String(value))}
          onChange={(value) => props.onChange({ [key]: value })}
        />
      ))}

      <div className="flex min-h-8 items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-[#f5f5f5]">Compare before and after</div>
          <div className="mt-0.5 text-[11.5px] leading-4 text-[#8a8a8a]">Splits the preview down the middle</div>
        </div>
        <button
          className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors ${props.compare ? "bg-[#ff4b4b]" : "bg-white/[0.16]"}`}
          type="button"
          role="switch"
          aria-checked={props.compare}
          aria-label="Compare before and after"
          onClick={() => props.onCompare(!props.compare)}
        >
          <span className={`absolute top-0.5 size-[18px] rounded-full bg-white transition-[left] duration-150 ${props.compare ? "left-[18px]" : "left-0.5"}`} />
        </button>
      </div>
      <button
        className="inline-flex h-[30px] items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[12.5px] font-semibold text-white transition hover:bg-white/10"
        type="button"
        data-color-reset
        onClick={props.onReset}
      >
        <RotateCcw size={13} /> {props.scope === "clip" ? "Follow the whole video" : "Reset colour"}
      </button>
    </section>
  );
}

function swatchFor(settings: ColorSettings): string {
  const stages = getColorStages(settings);
  const colors = swatchColors.map((rgb) => {
    const [r, g, b] = applyColorStages(stages, rgb).map((value) => Math.round(value * 255));
    return `rgb(${r} ${g} ${b})`;
  });
  return `linear-gradient(90deg, ${colors[0]} 0 33%, ${colors[1]} 33% 66%, ${colors[2]} 66%)`;
}

function LookTile(props: { label: string; detail?: string; selected: boolean; swatch: string; data: string; onClick: () => void }) {
  return (
    <button
      className={`grid min-w-0 gap-1.5 rounded-lg p-1.5 text-left transition ${props.selected ? "bg-white/[0.12] shadow-[inset_0_0_0_1.5px_#ff4b4b]" : "bg-white/[0.04] hover:bg-white/[0.08]"}`}
      type="button"
      role="radio"
      aria-checked={props.selected}
      data-color-look={props.data}
      onClick={props.onClick}
    >
      <span className="block h-7 rounded-md" style={{ background: props.swatch }} />
      <span className="flex min-w-0 items-baseline justify-between gap-1 px-0.5">
        <span className="truncate text-[12px] font-bold text-white">{props.label}</span>
        {props.detail ? <span className="shrink-0 text-[10.5px] font-semibold text-[#8a8a8a]">{props.detail}</span> : null}
      </span>
    </button>
  );
}
