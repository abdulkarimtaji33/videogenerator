import { describe, expect, it } from "vitest";
import { wordMatch } from "../src/voice/match";

describe("wordMatch (how many written words the recogniser heard back)", () => {
  it("is 1 when every word was heard, ignoring punctuation and case", () => {
    expect(wordMatch("नमस्ते दोस्तों! आज मैं आपको कहानी सुनाता हूँ।", ["नमस्ते", "दोस्तों", "आज", "मैं", "आपको", "कहानी", "सुनाता", "हूँ"])).toBe(1);
    expect(wordMatch("Hello, World!", ["hello", "WORLD"])).toBe(1);
  });

  it("is low for the garbled speech seen in a real take (the recogniser heard 'कुई कुई कुई कुई' for a 14-word Hindi sentence)", () => {
    const m = wordMatch("क्या तुमने कभी सोचा है कि पुरानी लाइब्रेरी के दरवाज़े के पीछे क्या छिपा है", ["कुई", "कुई", "कुई", "कुई"]);
    expect(m).toBeLessThan(0.15);
  });

  it("costs one word for each wrong, missing or extra word, and is 0 when nothing was heard", () => {
    expect(wordMatch("a b c d", ["a", "b", "x", "d"])).toBeCloseTo(0.75);
    expect(wordMatch("a b c d", ["a", "b"])).toBeCloseTo(0.5);
    expect(wordMatch("a b", ["a", "b", "c", "d"])).toBeCloseTo(0);
    expect(wordMatch("a b c d", [])).toBe(0);
    expect(wordMatch("", ["a"])).toBe(0);
  });
});
