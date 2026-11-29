// Measures how fast each voice speaks, from real narration files: words per second of the SPOKEN part (first to last word).
// Usage: npx ts-node scripts/speech-rate.ts [projectId ...]   (default: every storage/shorts/project-* folder)
import fs from "fs";
import path from "path";

const root = path.join(process.cwd(), "storage", "shorts");
const ids = process.argv.slice(2).length ? process.argv.slice(2).map((n) => `project-${n}`) : fs.readdirSync(root).filter((d) => /^project-\d+$/.test(d));
for (const id of ids) {
  const work = path.join(root, id, "work");
  if (!fs.existsSync(work)) continue;
  let words = 0;
  let spoken = 0;
  let lines = 0;
  for (const f of fs.readdirSync(work).filter((x) => /^words-shot-\d+\.json$/.test(x))) {
    try {
      const w = JSON.parse(fs.readFileSync(path.join(work, f), "utf-8")) as { word: string; start: number; end: number }[];
      if (!w.length) continue;
      words += w.length;
      spoken += w[w.length - 1].end - w[0].start;
      lines++;
    } catch {
      /* skip unreadable file */
    }
  }
  if (spoken > 0) console.log(`${id}: ${lines} lines, ${words} words in ${spoken.toFixed(1)} s spoken = ${(words / spoken).toFixed(2)} words/s`);
}
