/**
 * Where the export dialog may write. The renderer names a target path, but
 * main only writes to one it can vouch for: a file in the app's own default
 * export folder, or a folder and name the user picked in a save dialog.
 * Anything else is refused, so a compromised renderer cannot aim FFmpeg at an
 * arbitrary file.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { extraShapeFileSuffixes } from "../shared/editor-domain/canvas";
import type { ExportSaveTarget, ExportVideoFormat } from "../shared/types";

/** A file name stem safe on every platform, trimmed to 80 characters. */
export function sanitizeExportStem(value: string): string {
  const safeValue = value
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[-.]+|[-.\s]+$/g, "")
    .slice(0, 80)
    .trim();
  return safeValue || "open-video-craft-export";
}

/**
 * Whether a stem is fine to write in the default export folder: no folder
 * separators or characters Windows forbids, no leading dot or dash, no
 * trailing dot or space, and not a reserved device name.
 */
export function isSafeExportStem(stem: string): boolean {
  return stem.length > 0 &&
    stem.length <= 120 &&
    !/[<>:"/\\|?*\x00-\x1F]/.test(stem) &&
    !/^[-.\s]/.test(stem) &&
    !/[.\s]$/.test(stem) &&
    !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem);
}

/**
 * `name.mp4`, or `name (2).mp4` and so on when that file is already there.
 * A name whose subtitle files (`name.srt`, `name.fr.srt`) are left from an
 * earlier export counts as taken too, since subtitles never overwrite.
 */
export async function uniqueExportPath(filePath: string): Promise<string> {
  const extension = path.extname(filePath);
  const stem = filePath.slice(0, filePath.length - extension.length);
  const siblings = await listFiles(path.dirname(filePath));
  const isTaken = async (candidateStem: string) => {
    if (await pathExists(`${candidateStem}${extension}`)) return true;
    const base = path.basename(candidateStem).toLowerCase();
    return siblings.some((name) => name.startsWith(`${base}.`) && name.endsWith(".srt") &&
      /^[\w-]*$/.test(name.slice(base.length + 1, -4)));
  };
  if (!await isTaken(stem)) return filePath;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${stem} (${index})`;
    if (!await isTaken(candidate)) return `${candidate}${extension}`;
  }
  throw new Error("Too many exports share this name. Pick another name.");
}

export class ExportTargets {
  /** dir+stem the user picked in a save dialog → the extension they picked it with. */
  private readonly chosen = new Map<string, string>();
  private readonly finished = new Set<string>();

  constructor(
    private readonly getDefaultDirectory: () => string,
    private readonly platform: NodeJS.Platform = process.platform
  ) {}

  defaultTarget(name: string): ExportSaveTarget {
    return { directory: this.getDefaultDirectory(), stem: sanitizeExportStem(name), chosen: false };
  }

  /** Record a path the user picked in a save dialog and return it as a target. */
  rememberChosen(filePath: string): ExportSaveTarget {
    const normalized = path.normalize(filePath);
    const extension = path.extname(normalized);
    const directory = path.dirname(normalized);
    const stem = path.basename(normalized, extension);
    this.chosen.set(this.key(directory, stem), extension.toLowerCase());
    return { directory, stem, chosen: true };
  }

  /**
   * The path to write for a requested target, or an error when main cannot
   * vouch for it. A picked file keeps its exact name, since the save dialog
   * already asked about replacing it; every other case gets a free name.
   */
  async resolve(requested: string, format: ExportVideoFormat): Promise<string> {
    if (typeof requested !== "string" || !path.isAbsolute(requested)) {
      throw new Error("Pick where to save the export again.");
    }
    const normalized = path.normalize(requested);
    const extension = path.extname(normalized);
    if (extension.toLowerCase() !== `.${format}`) {
      throw new Error("The export's file name does not match its format.");
    }
    const directory = path.dirname(normalized);
    const stem = path.basename(normalized, extension);
    const chosenExtension = this.chosen.get(this.key(directory, stem));
    if (chosenExtension !== undefined) {
      return chosenExtension === extension.toLowerCase() ? normalized : uniqueExportPath(normalized);
    }
    // The other shapes of one export sit next to the picked file, named
    // `<picked>-vertical` and so on; they never replace an existing file.
    const shapeSuffix = extraShapeFileSuffixes.find((suffix) => stem.toLowerCase().endsWith(suffix));
    if (shapeSuffix && this.chosen.has(this.key(directory, stem.slice(0, -shapeSuffix.length)))) {
      return uniqueExportPath(normalized);
    }
    if (this.samePath(directory, this.getDefaultDirectory()) && isSafeExportStem(stem)) {
      await fs.mkdir(directory, { recursive: true });
      return uniqueExportPath(normalized);
    }
    throw new Error("Pick where to save the export again.");
  }

  rememberFinished(filePath: string): void {
    this.finished.add(this.normalizeKey(filePath));
  }

  /** Only files this session exported may be shown in the file manager. */
  isFinished(filePath: unknown): filePath is string {
    return typeof filePath === "string" && this.finished.has(this.normalizeKey(filePath));
  }

  private key(directory: string, stem: string): string {
    return this.normalizeKey(path.join(directory, stem));
  }

  private samePath(left: string, right: string): boolean {
    return this.normalizeKey(left) === this.normalizeKey(right);
  }

  private normalizeKey(value: string): string {
    const normalized = path.normalize(value).replace(/[\\/]+$/, "");
    return this.platform === "win32" || this.platform === "darwin" ? normalized.toLowerCase() : normalized;
  }
}

async function listFiles(directory: string): Promise<string[]> {
  try {
    return (await fs.readdir(directory)).map((name) => name.toLowerCase());
  } catch {
    return [];
  }
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}
