// Anchor check: a vision model looks at each anchor's reference image and says whether it is what the brief locked
// (a robot is a robot and not a human child, a palm-sized lantern is an object and not a full-body figure, the style matches).
// A wrong reference spreads to every shot, so it is caught here, before any shot image or paid clip is made.
// This is a separate step AFTER the images; the plan review still never looks at media. ANCHOR_CHECK=on enables it.

import fs from "fs";
import { z } from "zod";
import { parseJsonLoose } from "../jsonLoose";
import { geminiGenerate } from "../providers/gemini";
import type { AnchorSpec, CreativeBrief } from "../niche/types";

const Verdict = z.object({
  matches: z.boolean().catch(true),
  problems: z.array(z.string()).catch([]),
  looksHuman: z.boolean().nullish().transform((v) => v ?? false),
  style: z.string().nullish().transform((v) => v ?? ""),
});
export type AnchorVerdict = z.infer<typeof Verdict> & { ok: boolean; reason: string };

export const anchorCheckEnabled = () => process.env.ANCHOR_CHECK === "on";

export const CHECK_SYSTEM =
  "You check ONE reference image of a character or object for an AI video, against the written description it must match. Reply with ONLY JSON: " +
  '{"matches": boolean, "looksHuman": boolean, "style": "3d-animated"|"anime"|"photo"|"other", "problems": [string]}. ' +
  "matches is false when the picture contradicts the description (wrong kind of thing, wrong colours or parts, a body where the description says an object, a human face where it says a robot, a photograph where it says animated). " +
  "looksHuman is true when the subject has a human face or human skin. Each problem is one short sentence about what is WRONG; an empty list when everything fits.";

/** Turns the model's verdict into a pass or a reason, including the rules the brief sets (robot not human, style). Pure, so it is tested. */
export function judge(v: z.infer<typeof Verdict>, anchor: AnchorSpec, wantStyle: "anime" | "animated" | "photoreal"): AnchorVerdict {
  const problems = [...v.problems];
  const robot = /\b(robot|robots|android|droid|mechanical)\b/i.test(`${anchor.name} ${anchor.lockedFeatures}`);
  if (robot && v.looksHuman) problems.push("it has a human face or skin, but it must be a mechanical robot");
  if (wantStyle === "animated" && v.style === "photo") problems.push("it is a photograph, but the style is 3D animated");
  if (wantStyle === "anime" && v.style === "photo") problems.push("it is a photograph, but the style is anime");
  const ok = v.matches && problems.length === 0;
  return { ...v, problems, ok, reason: problems.join("; ") };
}

export async function checkAnchorImage(args: {
  file: string;
  anchor: AnchorSpec;
  brief: CreativeBrief;
  wantStyle: "anime" | "animated" | "photoreal";
  /** Injectable for tests: the vision call. */
  ask?: (system: string, user: string, images: { mime: string; base64: string }[]) => Promise<string>;
}): Promise<AnchorVerdict> {
  const { file, anchor, wantStyle } = args;
  const ask = args.ask ?? ((s, u, images) => geminiGenerate(s, u, { images, thinking: "low" }));
  const img = { mime: file.toLowerCase().endsWith(".jpg") || file.toLowerCase().endsWith(".jpeg") ? "image/jpeg" : "image/png", base64: fs.readFileSync(file).toString("base64") };
  const user = `Name: ${anchor.name}\nKind: ${anchor.kind}\nMust match: ${anchor.lockedFeatures}${anchor.scale ? `\nSize: ${anchor.scale}` : ""}\nStyle wanted: ${wantStyle}\nLook at the image and answer.`;
  const raw = await ask(CHECK_SYSTEM, user, [img]);
  return judge(Verdict.parse(parseJsonLoose(raw)), anchor, wantStyle);
}
