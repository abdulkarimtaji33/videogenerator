"use client";
import { useEffect, useState } from "react";

// Only one voice plays at a time: starting a take pauses the one that was playing.
let current: HTMLAudioElement | null = null;
export function playExclusive(a: HTMLAudioElement): Promise<void> {
  if (current && current !== a) current.pause();
  current = a;
  return a.play();
}

const peaksCache = new Map<string, number[]>();

/** Loudness peaks of an audio file (for the waveform). Falls back to a flat line when the browser cannot decode it. */
export function usePeaks(url: string, bars = 96): { peaks: number[] | null; failed: boolean } {
  const [peaks, setPeaks] = useState<number[] | null>(peaksCache.get(`${url}|${bars}`) ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const key = `${url}|${bars}`;
    const cached = peaksCache.get(key);
    if (cached) {
      setPeaks(cached);
      return;
    }
    let dead = false;
    (async () => {
      try {
        const buf = await (await fetch(url)).arrayBuffer();
        const Ctx = window.AudioContext || (window as any).webkitAudioContext;
        const ctx = new Ctx();
        const audio = await ctx.decodeAudioData(buf);
        void ctx.close();
        const data = audio.getChannelData(0);
        const step = Math.max(1, Math.floor(data.length / bars));
        const out: number[] = [];
        for (let i = 0; i < bars; i++) {
          let max = 0;
          const from = i * step;
          const to = Math.min(data.length, from + step);
          for (let j = from; j < to; j += Math.max(1, Math.floor(step / 40))) max = Math.max(max, Math.abs(data[j]));
          out.push(max);
        }
        const top = Math.max(...out, 0.001);
        const norm = out.map((v) => Math.max(0.06, v / top));
        peaksCache.set(key, norm);
        if (!dead) setPeaks(norm);
      } catch {
        if (!dead) setFailed(true);
      }
    })();
    return () => {
      dead = true;
    };
  }, [url, bars]);
  return { peaks, failed };
}

export const fmtSeconds = (s: number) => `${s.toFixed(1)} s`;
