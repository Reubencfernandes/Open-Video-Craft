/**
 * How loud a file's background hiss is, for noise removal. FFmpeg's afftdn
 * works well only when told a noise floor at or just above the real one, so
 * each file is measured once: the RMS of every 0.1 s, and the quietest tenth
 * of those (digital silence left out) is the hiss.
 */
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { resolveFfmpegPath } from "./ffmpeg";

/** afftdn is told a floor this far above the measured hiss. */
const floorMarginDb = 5;
const fallbackFloorDb = -50;
const cache = new Map<string, { key: string; floor: number }>();

/** The afftdn noise floor for this file, in dB. */
export async function getNoiseFloorDb(filePath: string): Promise<number> {
  const stats = await fs.stat(filePath);
  const key = `${stats.size}:${stats.mtimeMs}`;
  const cached = cache.get(filePath);
  if (cached?.key === key) return cached.floor;
  const levels = await readWindowLevels(filePath).catch(() => []);
  const floor = pickNoiseFloor(levels);
  cache.set(filePath, { key, floor });
  return floor;
}

/** The quietest tenth of the windows that aren't digital silence, plus the margin. */
export function pickNoiseFloor(levels: readonly number[]): number {
  const heard = levels.filter((level) => Number.isFinite(level) && level > -90).sort((a, b) => a - b);
  if (heard.length === 0) return fallbackFloorDb;
  const hiss = heard[Math.floor((heard.length - 1) * 0.1)];
  return Math.min(-25, Math.max(-80, Math.round(hiss + floorMarginDb)));
}

function readWindowLevels(filePath: string): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveFfmpegPath(), [
      "-hide_banner", "-nostdin", "-i", filePath, "-vn",
      "-af", "aresample=48000,asetnsamples=n=4800:p=0,astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=RMS_level," +
        "ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file=-",
      "-f", "null", "-"
    ], { windowsHide: true });
    const levels: number[] = [];
    let partial = "";
    child.stdout.on("data", (chunk: Buffer) => {
      const lines = (partial + chunk.toString("utf8")).split(/\r?\n/);
      partial = lines.pop() ?? "";
      for (const line of lines) {
        const match = /RMS_level=(-?[\d.]+|-?inf)/.exec(line);
        if (match) levels.push(match[1].endsWith("inf") ? -Infinity : Number(match[1]));
      }
    });
    child.stderr.resume();
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(levels) : reject(new Error(`FFmpeg exit ${code}`))));
  });
}
