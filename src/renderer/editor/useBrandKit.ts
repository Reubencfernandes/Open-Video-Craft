/** The saved brand kit, read from app settings and kept fresh across windows. */
import { useCallback, useEffect, useState } from "react";
import type { BrandKitFileKind, BrandKitPart, BrandKitPatch, BrandKitView } from "../../shared/brand-kit";

export function useBrandKit() {
  const [kit, setKit] = useState<BrandKitView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (task: () => Promise<BrandKitView | null>) => {
    try {
      const view = await task();
      if (view) setKit(view);
      setError(null);
    } catch (taskError) {
      setError(taskError instanceof Error ? taskError.message : String(taskError));
    }
  }, []);

  const refresh = useCallback(() => run(() => window.openVideoCraft.brandKit.get()), [run]);

  useEffect(() => {
    void refresh();
    // The kit is edited from the dashboard; pick up changes when coming back.
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  return {
    kit,
    error,
    refresh,
    update: (patch: BrandKitPatch) => run(() => window.openVideoCraft.brandKit.update(patch)),
    chooseFile: (kind: BrandKitFileKind) => run(() => window.openVideoCraft.brandKit.chooseFile(kind)),
    clearFile: (kind: BrandKitFileKind) => run(() => window.openVideoCraft.brandKit.clearFile(kind))
  };
}

export type BrandKitController = ReturnType<typeof useBrandKit>;

export function describeMissingBrandPart(part: BrandKitPart): string {
  if (part === "watermark") return "Add a logo to your brand kit first.";
  if (part === "intro") return "Add an intro clip to your brand kit first.";
  if (part === "outro") return "Add an outro clip to your brand kit first.";
  return "Add a name for the lower third to your brand kit first, and make sure the video is long enough.";
}
