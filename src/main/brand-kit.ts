/**
 * Saves the brand kit in userData: brand-kit.json plus copies of the logo,
 * intro and outro in a brand-kit folder, so a kit keeps working after the
 * original files move.
 */
import { promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  applyBrandKitPatch,
  createDefaultBrandKit,
  normalizeBrandKit
} from "../shared/brand-kit";
import type { BrandKit, BrandKitFile, BrandKitFileKind, BrandKitView } from "../shared/brand-kit";
import { getImportedMediaKind, getSupportedMediaExtension } from "./media-import";

export interface BrandKitMediaProbe {
  size: (filePath: string) => Promise<{ width: number; height: number } | null>;
  durationMs: (filePath: string) => Promise<number | null>;
}

/** Logos larger than this are not inlined as a preview. */
const maxLogoPreviewBytes = 4 * 1024 * 1024;

export class BrandKitStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly directory: string,
    private readonly probe: BrandKitMediaProbe
  ) {}

  private get filePath(): string {
    return path.join(this.directory, "brand-kit.json");
  }

  private get filesDirectory(): string {
    return path.join(this.directory, "brand-kit");
  }

  async get(): Promise<BrandKit> {
    return this.enqueue(() => this.read());
  }

  async getView(): Promise<BrandKitView> {
    return this.toView(await this.get());
  }

  async update(patch: unknown): Promise<BrandKitView> {
    const kit = await this.enqueue(async () => {
      const next = applyBrandKitPatch(await this.read(), patch);
      await this.write(next);
      return next;
    });
    return this.toView(kit);
  }

  /** Copies `sourcePath` into the kit as its logo, intro or outro. */
  async setFile(kind: BrandKitFileKind, sourcePath: string): Promise<BrandKitView> {
    const extension = getSupportedMediaExtension(sourcePath);
    const mediaKind = extension ? getImportedMediaKind(extension) : null;
    if (!extension || (kind === "logo" ? mediaKind !== "image" : mediaKind !== "video")) {
      throw new Error(kind === "logo" ? "The logo has to be a PNG, JPG, WebP or GIF image." : "Intro and outro clips have to be videos.");
    }
    const stat = await fs.stat(sourcePath);
    if (!stat.isFile()) throw new Error("Choose a file.");

    const storedName = `${kind}-${randomUUID()}.${extension}`;
    await fs.mkdir(this.filesDirectory, { recursive: true });
    const storedPath = path.join(this.filesDirectory, storedName);
    await fs.copyFile(sourcePath, storedPath);
    const size = await this.probe.size(storedPath).catch(() => null);
    const durationMs = kind === "logo" ? null : await this.probe.durationMs(storedPath).catch(() => null);
    const file: BrandKitFile = {
      fileName: path.basename(sourcePath),
      storedName,
      width: size?.width ?? null,
      height: size?.height ?? null,
      duration: durationMs === null ? null : durationMs / 1000
    };

    const kit = await this.enqueue(async () => {
      const current = await this.read();
      const previous = current[kind];
      const next = { ...current, [kind]: file };
      await this.write(next);
      if (previous) await this.removeStored(previous.storedName);
      return next;
    });
    return this.toView(kit);
  }

  async clearFile(kind: BrandKitFileKind): Promise<BrandKitView> {
    const kit = await this.enqueue(async () => {
      const current = await this.read();
      const previous = current[kind];
      const next = { ...current, [kind]: null };
      await this.write(next);
      if (previous) await this.removeStored(previous.storedName);
      return next;
    });
    return this.toView(kit);
  }

  /** The absolute path of a kit file, or null when the kit has none. */
  async resolveFile(kind: BrandKitFileKind): Promise<string | null> {
    const kit = await this.get();
    const file = kit[kind];
    if (!file) return null;
    const filePath = path.join(this.filesDirectory, file.storedName);
    try {
      return (await fs.stat(filePath)).isFile() ? filePath : null;
    } catch {
      return null;
    }
  }

  private async toView(kit: BrandKit): Promise<BrandKitView> {
    let logoUrl: string | null = null;
    if (kit.logo) {
      const logoPath = path.join(this.filesDirectory, kit.logo.storedName);
      try {
        const stat = await fs.stat(logoPath);
        if (stat.size <= maxLogoPreviewBytes) {
          const extension = path.extname(logoPath).slice(1).toLowerCase();
          const mime = extension === "jpg" ? "jpeg" : extension;
          logoUrl = `data:image/${mime};base64,${(await fs.readFile(logoPath)).toString("base64")}`;
        }
      } catch {
        logoUrl = null;
      }
    }
    return { ...kit, logoUrl };
  }

  private async read(): Promise<BrandKit> {
    try {
      return normalizeBrandKit(JSON.parse(await fs.readFile(this.filePath, "utf8")));
    } catch {
      // A missing or broken kit file must not stop the app from opening.
      return createDefaultBrandKit();
    }
  }

  private async write(kit: BrandKit): Promise<void> {
    await fs.mkdir(this.directory, { recursive: true });
    const tempPath = path.join(this.directory, `.brand-kit.json.${randomUUID()}.tmp`);
    try {
      await fs.writeFile(tempPath, `${JSON.stringify(kit, null, 2)}\n`);
      await fs.rename(tempPath, this.filePath);
    } catch (error) {
      await fs.rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private async removeStored(storedName: string): Promise<void> {
    await fs.rm(path.join(this.filesDirectory, storedName), { force: true }).catch(() => undefined);
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }
}
