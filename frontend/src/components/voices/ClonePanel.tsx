"use client";
import { useEffect, useRef, useState } from "react";
import { cloneVoice, fileToBase64, LANG_NAME, langStyle, type Lang, type LibraryVoice } from "@/lib/voices";
import { Button, Card, ErrorNote, Field, inputCls } from "@/components/ui";

export default function ClonePanel({ lang, online, onCreated }: { lang: Lang; online: boolean; onCreated: (v: LibraryVoice) => void }) {
  const [name, setName] = useState("");
  const [refText, setRefText] = useState("");
  const [consent, setConsent] = useState(false);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [filename, setFilename] = useState("reference.wav");
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const previewUrl = useRef<string>("");
  const { dir, style } = langStyle(lang);

  useEffect(() => () => { if (previewUrl.current) URL.revokeObjectURL(previewUrl.current); }, []);

  function setAudio(b: Blob, fname: string) {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = URL.createObjectURL(b);
    setBlob(b);
    setFilename(fname);
  }

  async function record() {
    setErr(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const type = rec.mimeType || "audio/webm";
        setAudio(new Blob(chunks, { type }), `recording.${type.includes("ogg") ? "ogg" : "webm"}`);
        setRecording(false);
      };
      rec.start();
      recorder.current = rec;
      setRecording(true);
    } catch {
      setErr("The microphone is not available. Allow it in the browser, or upload a file instead.");
    }
  }

  async function submit() {
    setErr(null);
    setMsg(null);
    if (!blob) return setErr("Add a recording or a file first.");
    if (blob.size > 15 * 1024 * 1024) return setErr("The recording is too large (15 MB at most).");
    setBusy(true);
    try {
      const r = await cloneVoice({ name: name.trim(), language: lang, referenceText: refText.trim(), audioBase64: await fileToBase64(blob), filename, mime: blob.type || "audio/wav", consent: true });
      onCreated({ ...r.profile, engine: "voicestudio", slots: [] });
      setMsg(`Created “${r.profile.name}”. It is selected in Compare.`);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  const ready = !!blob && name.trim().length > 0 && refText.trim().length > 1 && consent && online;
  return (
    <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <Card title={`Clone a ${LANG_NAME[lang]} voice`}>
        <div className="space-y-4">
          <Field label="Reference audio" hint="5 to 30 seconds of clear speech, no music or noise. A recording or a wav/mp3 file.">
            <div className="flex flex-wrap items-center gap-3">
              <label className="cursor-pointer rounded-lg border border-border px-3.5 py-2 text-sm font-medium hover:border-accent hover:text-accent">
                Upload a file
                <input type="file" accept="audio/*" className="sr-only" onChange={(e) => e.target.files?.[0] && setAudio(e.target.files[0], e.target.files[0].name)} />
              </label>
              {recording ? (
                <Button variant="danger" onClick={() => recorder.current?.stop()}>■ Stop recording</Button>
              ) : (
                <Button variant="ghost" onClick={record}>● Record</Button>
              )}
              {recording && <span className="flex items-center gap-1.5 text-xs text-danger"><span className="h-2 w-2 animate-pulse rounded-full bg-danger" />Recording…</span>}
            </div>
            {blob && !recording && <audio controls src={previewUrl.current} className="mt-3 w-full" />}
          </Field>
          <Field label="What is said in the audio" hint={`Write the exact words spoken, in ${LANG_NAME[lang]}.`}>
            <textarea value={refText} onChange={(e) => setRefText(e.target.value)} rows={2} dir={dir} style={style} maxLength={500} className={`${inputCls} ${dir === "rtl" ? "text-right" : ""}`} />
          </Field>
          <Field label="Voice name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className={inputCls} /></Field>
          <label className="flex items-start gap-3 rounded-lg border border-border bg-surface-muted p-3 text-sm">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
            <span>This is <strong>my own voice</strong>, or I have the right and the person&apos;s permission to clone it.</span>
          </label>
          <div className="flex items-center gap-3">
            <Button onClick={submit} disabled={!ready || busy}>{busy ? "Creating…" : "Create cloned voice"}</Button>
            {!online && <span className="text-xs text-danger">Server offline</span>}
          </div>
          <ErrorNote error={err} />
          {msg && <p className="rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{msg}</p>}
        </div>
      </Card>
      <Card title="Good to know">
        <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
          <li>Cloned voices are for your own voice, or one you have permission to use. Never clone a real person without their consent.</li>
          <li>The generated speech carries an AI watermark from VoiceStudio.</li>
          <li>Clone quality depends on a clean reference: one speaker, no echo.</li>
          <li>The model&apos;s licence is non-commercial (CC-BY-NC). Check it before monetising a channel.</li>
        </ul>
      </Card>
    </div>
  );
}
