"use client";
import { usePeaks } from "./audio";

/** Waveform bars; the part already played is solid accent colour. Click or use the arrow keys to seek. */
export default function Waveform({ url, progress, onSeek, label }: { url: string; progress: number; onSeek: (fraction: number) => void; label: string }) {
  const { peaks, failed } = usePeaks(url);
  const bars = peaks ?? Array.from({ length: 96 }, (_, i) => 0.18 + 0.1 * Math.sin(i / 3));
  const playedTo = Math.round(progress * bars.length);
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onSeek(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") onSeek(Math.min(1, progress + 0.05));
        if (e.key === "ArrowLeft") onSeek(Math.max(0, progress - 0.05));
      }}
      className={`flex h-14 w-full cursor-pointer items-center gap-[2px] rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${peaks || failed ? "" : "animate-pulse"}`}
    >
      {bars.map((h, i) => (
        <span key={i} className={`flex-1 rounded-full transition-colors ${i < playedTo ? "bg-accent" : "bg-accent/25"}`} style={{ height: `${Math.round(h * 100)}%`, minHeight: 3 }} />
      ))}
    </div>
  );
}
