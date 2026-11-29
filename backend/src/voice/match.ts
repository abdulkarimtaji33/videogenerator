// How clearly a take was spoken: the speech-recognition model listens to the finished audio, and this counts how many of the written words
// it heard back. It measures clarity (garbled or mispronounced speech scores low), NOT whether a voice sounds native or natural:
// only a listener who speaks the language can judge that.

const normalise = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

/** 0 to 1: the share of the written words that were heard back (word-level edit distance, so one wrong or missing word costs one). */
export function wordMatch(expected: string, heard: string[]): number {
  const a = normalise(expected);
  const b = heard.flatMap(normalise);
  if (!a.length) return 0;
  if (!b.length) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return Math.max(0, 1 - prev[b.length] / a.length);
}
