// The VoiceStudio API key. It changes every Colab session, so it is read at CALL time (not when the backend starts): a new session only
// needs the key file updated, no backend restart. Order: the key file, then the VOICESTUDIO_API_KEY environment variable (backend/.env).
// The key is never written to voice-settings.json, never sent to the browser, and the key file is git-ignored.

import fs from "fs";
import path from "path";

export const voiceKeyFile = () => process.env.VOICESTUDIO_KEY_FILE || path.join(process.cwd(), "storage", "voice-key.txt");

/** The current key, or "" when there is none. A file that is missing or empty falls back to the environment variable. */
export function readVoiceKey(): string {
  try {
    const k = fs.readFileSync(voiceKeyFile(), "utf-8").trim();
    if (k) return k;
  } catch {
    /* no key file: use the environment variable */
  }
  return (process.env.VOICESTUDIO_API_KEY || "").trim();
}
