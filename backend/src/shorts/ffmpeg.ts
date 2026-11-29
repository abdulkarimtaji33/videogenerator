import { spawn } from "child_process";
import fs from "fs";

// ffmpeg-static / ffprobe-static ship real binaries inside node_modules, so no system install is needed.
// eslint-disable-next-line @typescript-eslint/no-var-requires
export const FFMPEG: string = require("ffmpeg-static");
// eslint-disable-next-line @typescript-eslint/no-var-requires
export const FFPROBE: string = require("ffprobe-static").path;

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function run(bin: string, args: string[], opts: { cwd?: string; onStdout?: (chunk: string) => void } = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { cwd: opts.cwd, windowsHide: true });
    let stdout = "";
    let stderr = "";
    p.stdout.on("data", (d) => {
      if (opts.onStdout) opts.onStdout(String(d));
      else stdout += d;
    });
    p.stderr.on("data", (d) => (stderr += d));
    p.on("error", reject);
    p.on("close", (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

/** Seconds of output ffmpeg has written, read from the "-progress" lines it prints ("out_time_us=1234567"); null for other lines. Pure, so it is tested. */
export function outSecondsFrom(chunk: string): number | null {
  let last: number | null = null;
  for (const m of chunk.matchAll(/out_time_(?:us|ms)=(\d+)/g)) last = Number(m[1]) / 1_000_000;
  return last;
}

/** Runs ffmpeg and throws with the tail of stderr when it fails. `onProgress` gets the seconds of output written so far. */
export async function ff(args: string[], opts: { cwd?: string; onProgress?: (outSeconds: number) => void } = {}): Promise<RunResult> {
  const progress = opts.onProgress ? ["-progress", "pipe:1", "-nostats"] : [];
  const r = await run(FFMPEG, ["-hide_banner", "-y", ...progress, ...args], {
    cwd: opts.cwd,
    onStdout: opts.onProgress
      ? (chunk) => {
          const sec = outSecondsFrom(chunk);
          if (sec !== null) opts.onProgress?.(sec);
        }
      : undefined,
  });
  if (r.code !== 0) throw new Error(`ffmpeg failed (exit ${r.code}): ${r.stderr.slice(-1800)}`);
  return r;
}

export interface ProbeInfo {
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  hasVideo: boolean;
  videoCodec: string;
  audioCodec: string;
  bitrateKbps: number;
  sizeBytes: number;
  pixFmt: string;
  profile: string;
}

export async function probe(file: string): Promise<ProbeInfo> {
  const r = await run(FFPROBE, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file]);
  if (r.code !== 0) throw new Error(`ffprobe failed for ${file}: ${r.stderr.slice(-500)}`);
  const j = JSON.parse(r.stdout);
  const v = (j.streams || []).find((s: any) => s.codec_type === "video");
  const a = (j.streams || []).find((s: any) => s.codec_type === "audio");
  const [num, den] = String(v?.avg_frame_rate || "0/1").split("/").map(Number);
  return {
    duration: Number(j.format?.duration || v?.duration || 0),
    width: Number(v?.width || 0),
    height: Number(v?.height || 0),
    fps: den ? Math.round((num / den) * 100) / 100 : 0,
    hasAudio: !!a,
    hasVideo: !!v,
    videoCodec: v?.codec_name || "",
    audioCodec: a?.codec_name || "",
    bitrateKbps: Math.round(Number(j.format?.bit_rate || 0) / 1000),
    sizeBytes: Number(j.format?.size || 0),
    pixFmt: v?.pix_fmt || "",
    profile: v?.profile || "",
  };
}

/**
 * True when the file is a video that can really be read: it exists, is not tiny, ffprobe can open it (a download cut short
 * has no "moov atom" and fails here) and it has a video stream of at least `minSeconds`. Never throws.
 */
export async function isPlayableVideo(file: string, minSeconds = 0.5): Promise<boolean> {
  try {
    if (!fs.existsSync(file) || fs.statSync(file).size < 50_000) return false;
    const info = await probe(file);
    return info.hasVideo && info.duration >= minSeconds;
  } catch {
    return false;
  }
}
