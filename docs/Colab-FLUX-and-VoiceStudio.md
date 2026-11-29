# How the Colab GPU setup works (FLUX images + VoiceStudio voices)

This project has no fast GPU on the PC, so two heavy jobs run on a free Google Colab T4 GPU and the app talks to them over the internet:

| Job | What runs on Colab | What the app uses it for |
|---|---|---|
| Images | FLUX (stable-diffusion.cpp `sd-server`, port 7860) | Shot images and anchor images |
| Voices | VoiceStudio (engine OmniVoice, port 3900) | Urdu / Hindi / English narration and character voices |

Each one is a server started by a script from this repo's `kaggle/` folder, and each gets its own public address through a Cloudflare "quick tunnel". The app only needs that address.

No keys or tunnel addresses are written in this file. The voice server's key lives in `backend/.env` as `VOICESTUDIO_API_KEY`.

## The picture

```
 this PC (backend :4501)                       Google Colab (T4 GPU, Linux)
 ----------------------                        ----------------------------------------
 images  -> src/providers/fluxLocal.ts  --->   cloudflared tunnel --> sd-server  :7860   (FLUX)
 speech  -> src/providers/voicestudio.ts --->  cloudflared tunnel --> VoiceStudio :3900   (OmniVoice)
            (both use src/net/reachable.ts + httpx.ts to pick an address that answers)
```

Addresses are random and change every session. They are stored (without secrets) in `backend/storage/image-settings.json` (`fluxUrl`) and `backend/storage/voice-settings.json` (`voicestudioUrl`). Both files are git-ignored.

## Starting it (about 2 minutes for FLUX and about 5 for VoiceStudio; no Google Drive needed)

You need a Colab notebook with the GPU runtime set to T4 (Runtime, Change runtime type), or a Kaggle notebook with "GPU T4 x2" and Internet on. The notebook has one code cell for FLUX and uses the Terminal panel for VoiceStudio, because a running cell blocks other cells but the terminal runs beside it.

**Changed on 2026-11-28:** the 65-minute FLUX compile is gone. The program is built once on GitHub and downloaded (see "The GitHub build of the FLUX server" below). The Google Drive mount (the old Step 0) was deleted from the notebook, because nothing needs Drive any more and mounting it needs a permission click each session. There is no Step 0.

### Step 1: FLUX (a notebook cell)
```
!curl -fsSL --retry 8 --retry-all-errors https://raw.githubusercontent.com/abdulkarimtaji33/videogenerator/main/kaggle/flux-server.sh -o f.sh; bash f.sh
```
What `kaggle/flux-server.sh` does, in order:
1. Gets the `sd-server` program, in this order: (a) from Google Drive, only if Drive happens to be mounted and has a saved copy; (b) **the prebuilt release from GitHub** (`sd-server-<tag>-sm75-cuda13.tgz`), which it checks (no missing libraries, `--help` runs); (c) only if both fail, it compiles stable-diffusion.cpp `master-1111-6874e49` itself (`-DGGML_CUDA_FA=OFF`; about 65 minutes on Colab's 2 cores, output in `/content/flux/build.log`, so the cell looks quiet during the compile: that is normal). **Measured on 2026-11-28:** the log said "using the prebuilt server (no build needed)" 5 seconds after the cell started.
2. Downloads the three models, resumable: image model 3.27 GB, text encoder 2.5 GB, image decoder 0.34 GB. Minutes on Colab.
3. Starts `sd-server` on 7860 and makes a test image.
4. Opens a Cloudflare tunnel and prints `FLUX_PUBLIC_URL=https://....trycloudflare.com`, then a heartbeat every 5 minutes.

Point the app at it (from `backend/`): `node scripts/set-flux-url.js <that address> --size 576x1024 --steps 4`. Use `node scripts/set-flux-url.js local` to go back to this PC's slow CPU build. Check it with `npx tsx scripts/check-gpu.ts`; measure speed with `npx tsx scripts/flux-bench.ts`.

**Whole start-up measured on 2026-11-28 (Colab T4, fresh runtime):** cell started 17:53:29, server program ready 17:53:34, the three models downloaded by 17:54:36, server up 17:54:42, test image 576x1024 OK in 29 s at 17:55:11, tunnel address printed 17:55:17: under 2 minutes. Through the tunnel the app's check got HTTP 200 in 2.2 s.

Measured earlier (2026-11-26, T4, through the app's own code): 576x1024 plain image 27 to 33 s; with 2 reference images 90 s. This PC's CPU: about 8.6 minutes plain at 384x640, about 16 minutes with references.

### Step 2: VoiceStudio (the Colab Terminal)
Open the Terminal panel (bottom left of the notebook) and run one line. **No key is typed any more** (changed 2026-11-28): the script makes up a fresh random key for the session and prints it.
```
curl -fsSL https://raw.githubusercontent.com/abdulkarimtaji33/videogenerator/main/kaggle/voicestudio-server.sh -o v.sh; nohup bash v.sh > /content/vs-run.log 2>&1 &
```
Read the key and the address from the log: `grep -E "KEY_GENERATED|PUBLIC_URL" /content/vs-run.log`. The line `VOICESTUDIO_KEY_GENERATED=...` is the key: copy it into `backend/.env` as `VOICESTUDIO_API_KEY` (then restart the backend, which only reads `.env` at start; a change that reads the key from a small file at call time instead, so no restart is needed, was begun but is not finished). `nohup ... &` matters: it keeps the server running if the terminal window disconnects or someone presses Ctrl+C. On Kaggle the same line works; its files go to `/kaggle/temp` instead of `/content` (the script picks the folder itself). You can still pass your own key with `VOICESTUDIO_KEY=<key>` in front of `nohup`.

What `kaggle/voicestudio-server.sh` does:
1. Installs `uv`, clones `debpalash/VoiceStudio`, runs `uv sync --python 3.11 --no-dev` (about 4 minutes on Colab).
2. Starts the server with `OMNIVOICE_API_KEY` set (all routes require the key; verified: 401 without it, 200 with it).
3. Opens a tunnel and prints `VOICESTUDIO_PUBLIC_URL=...` into `/content/vs-run.log`. Read it with `grep VOICESTUDIO_PUBLIC_URL /content/vs-run.log | tail -n 1`.
4. Restarts the server or the tunnel if either dies; prints a heartbeat every 5 minutes.

Point the app at it: `node scripts/set-voicestudio.js <that address>`. (Routes: `/elevenlabs/v1/...` takes the key as `xi-api-key`; the other routes take `Authorization: Bearer <key>`.)

### Step 3: the voice model (once per fresh server)
A fresh server has no model, and the first speech request is refused with `403 model_licence_required`.
1. Read the licence: `GET /models/licenses/details/k2-fsa/OmniVoice`. It is CC-BY-NC (non-commercial), plus Higgs Audio 2 and Meta Llama 3. **Accepting it is the owner's decision.** On 2026-11-28 the owner said not to worry about non-commercial use and to use the best voice, and it was accepted for this server.
2. Accept it: `POST /models/licenses/accept` with `{repo_id, fingerprint, accepted: true}` (the fingerprint comes from the details call).
3. Install it: `POST /models/install` with `{"repo_id":"k2-fsa/OmniVoice"}`, then watch `GET /models/install/status`. 3.27 GB at about 40 MB/s took about 1.5 minutes. Do not treat the word `bytes_done` as "done": wait until the job disappears from the list.
4. Make a sample: `npx tsx scripts/voice-sample.ts` (from `backend/`). It writes mp3 files to `backend/storage/voice-test/`.

### Step 4: word timings for captions (speech-recognition model)
Captions need the start and end time of every spoken word. VoiceStudio gets them by listening to the finished speech with a speech-recognition (ASR) model, and it **only estimates** them when no ASR model is installed (the files then show just 2 timing marks). A fresh server has none installed.
- Install Whisper large-v3 Turbo (`deepdml/faster-whisper-large-v3-turbo-ct2`, 1.6 GB, 99 languages including Urdu and Hindi, MIT licence, no acceptance needed): `POST /models/install` with `{"repo_id":"deepdml/faster-whisper-large-v3-turbo-ct2"}`. The download took about 40 seconds at 25 to 45 MB/s, after which the server needs a short time to finish. Wait until `GET /models/install/status` returns `{"jobs":[]}`.
- **Which route gives word timings (measured 2026-11-28):** `POST /v1/audio/transcriptions` (multipart: `file`, `response_format=verbose_json`, `timestamp_granularities[]=word`, key as `Authorization: Bearer`). It returns one segment per word with `start` and `end`. The ElevenLabs-style `POST /elevenlabs/v1/speech-to-text` returned the correct text but an **empty** `words` list for both `word` and `character` granularity, so the app does not use it (`src/providers/voicestudio.ts`).
- The server also has `POST /elevenlabs/v1/text-to-speech/{voice}/with-timestamps` (speech plus timings in one call); it was not tested.
- Check it worked: after a sample, the `.words.json` file next to the mp3 should have one entry per spoken word, not 2. Measured on the Hindi samples: 20 and 22 timings (about 6.5 s of speech each), e.g. `नमस्ते 0.0 to 0.6 s`, `दोस्तों 0.6 to 1.04 s`. Whisper's transcript of the Hindi sample matched the spoken text.

### Step 5: distinct voices per role
Without this every request uses the server's single default voice, so the male and female narrators sound alike. A voice is a "profile" built from a text description:
1. `POST /design/describe` with `{"description":"young adult male, moderate pitch, energetic"}` returns design settings (`attrs`) and an `instruct` string. It understands gender, age, pitch, style and accent words; other words (such as "warm" or "gruff") come back as `unmatched` and are ignored.
2. `POST /profiles` (multipart form) with `name`, `kind=design`, `vd_states=<the attrs JSON>`, `instruct`, `seed`, `language=Auto` creates the profile and returns its `id`. The seed fixes the voice, so the same seed gives the same voice.
3. Tell the app: `node scripts/set-voicestudio.js <address> --voice narrator=<id> --voice male-0=<id> --voice male-1=<id> --voice female-0=<id> --voice female-1=<id>`. The slots are `narrator`, `male-N` and `female-N`; a slot with no voice falls back to its role, then to the default.

Voices made on 2026-11-28 (descriptions and seeds; the ids belong to that one server session and are not reusable):

| Slot | Description | Seed |
|---|---|---|
| narrator | deep calm adult male, low pitch | 101 |
| male-0 | young adult male, moderate pitch | 202 |
| male-1 | middle-aged male, low pitch | 303 |
| female-0 | young adult female, high pitch | 404 |
| female-1 | middle-aged female, moderate pitch | 505 |

**Profiles live on the Colab disk and vanish when the session ends**, so each fresh server needs this step again (about 5 calls). Because the seed fixes the voice, recreating them with the same descriptions and seeds should give the same voices, but that has not been tested.

Note: the commercial-use warning is real. If a channel using these voices is monetized, check the licence terms first, or switch to an Apache-2.0 model (VoxCPM2, which has Hindi but no Urdu).

## The Voices module (page /voices in the app)
Open it at http://localhost:4500/voices (backend on :4501). It lets you hear every voice in **Hindi, Urdu and English** (one switch at the top), compare them side by side, and choose who speaks in videos. The new-project and channel menus offer Hindi and English; Urdu is available in this module and in the backend.

| Section | What it does |
|---|---|
| Compare | Pick a line (five sample lines per language, or your own) and several voices, press Generate: one card per voice with a waveform, play/pause, the words lighting up as they are spoken, a star rating, a **clarity chip**, playback speed, and "Use as narrator / male / female". |
| Library | All voices: VoiceStudio profiles and the Microsoft voices, with filters, rename, delete (inline confirm) and "add to compare". |
| Design | Make a voice from a description (gender, age, pitch, style, accent). Shows what the server understood and what it ignored. The reference sample is spoken in the voice's own language. "Try 4 seeds" makes four variants. |
| Catalog | The server's ready-made voices (1126 at last count, mostly English), filtered by language, gender, age and use. |
| Clone | From an upload or a microphone recording. A confirmation that the voice is your own, or that you have the rights, is required. |
| Cast | Per language: which voice is the narrator, male 1 and 2, female 1 and 2, plus speed (and, experimental, guidance and steps) for videos. |
| History | Every take made, rated and filtered. Takes are kept in `backend/storage/voice-lab` (git-ignored). |

Keyboard: click a card, Space plays or pauses, 1 to 5 rates it, the arrow keys move the waveform.

How it fits together: the browser only talks to the backend (`/api/voices/...`, `backend/src/routes/voices.ts`); the backend talks to VoiceStudio with the key from `backend/.env`. Takes are made one voice at a time (the GPU is shared). The server's health is checked with a 6 second cap and remembered for 15 seconds, so a down Colab never freezes the page: the Microsoft voices and the sample lines still work.

**The clarity chip, and what it can and cannot tell you.** After each VoiceStudio take, the speech-recognition model listens to it and the module counts how many of the written words it heard back. High ("clear") means it was spoken as written; low ("garbled?") means cut off or mispronounced speech. It does **not** say whether a voice sounds native or natural: only a speaker of the language can judge that, so rate takes yourself.

**The finding that matters most (measured 2026-11-28).** VoiceStudio has two ways to speak:
- the **standard route** (the ElevenLabs-style one, `/elevenlabs/v1/text-to-speech/...`): the finished Hindi samples came from it, and Whisper heard them back correctly (20 and 22 words, transcript equal to the text);
- the **native route** (`POST /generate`): a Hindi take through it was 1.9 s long for a 14-word sentence and Whisper heard it as "कुई कुई कुई कुई" (clarity 0%). A second probe sentence was also very short (1.63 s for 9 words).

So the app uses the standard route for videos and for Compare by default. The native route (it takes guidance, steps and a seed) is available as "experimental": it is used for videos only if guidance or steps are set in Cast. Whether its problem is the language code (`hi` instead of `Hindi`) is untested: `backend/scripts/voice-quality-probe.ts` tests exactly that, among other ideas.

### What was verified, and how (2026-11-28)
Verified for real (live server or real services):
- VoiceStudio status (online, CUDA T4, models installed); sample takes in Hindi, Urdu and English through the backend with the native route; the standard route and word timings from `/v1/audio/transcriptions`; design and profile creation (five voices). All earlier the same day while the Colab server was up.
- Microsoft voices through the module's API: an English take (3.5 s, 12 word timings); Hindi and Urdu worked in some tries and failed in others with Microsoft's own throttling (HTTP 429 or "no audio"), so they are intermittent, and the page shows the reason with a "Try again" button.
- In a real browser (Chrome, localhost:4500): Compare with two Hindi Microsoft voices (cards, waveform, play, the words lighting up in time), the Urdu line right to left, dark and light themes, and the Library, Design, Catalog, Cast and History sections in their offline state; the clarity chip on the stored garbled take.
- Tests: backend type-check, frontend type-check and `next build`; the full backend suite passed (38 files, 373 tests) before the last few changes; the module's own tests (take storage, cast, routes, failures, clarity) pass: see `backend/test/voiceLab.test.ts`, `voiceMatch.test.ts`, `voicestudio.test.ts`. VoiceStudio failure replies (a licence gate, a server error) come from a tiny local server, because a real server cannot be made to give them on demand; that is the only mock.

**NOT verified (the Colab server was down when this was finished):** the Catalog filters and previews (the language filter value is the full name, e.g. `Hindi`; one probe through the filter returned no items and was not repeated), using a catalog voice, Clone, designing a voice with a Hindi reference sentence and comparing it with the English-reference one, the native route with a language name, the cast being used by a real video, and any claim that a voice sounds better. Not checked visually: the layout at 1024 and 390 px wide (resizing the browser window was avoided because it is shared), and the page with VoiceStudio online (VoiceStudio cards and the clarity chip on fresh takes).

### Ready to run when the server is back
1. `node scripts/set-voicestudio.js <new address>` (see Starting it above), then open /voices.
2. `npx tsx scripts/voice-quality-probe.ts` (from `backend/`): makes comparable takes of one line (an existing voice on both routes, a new voice with a Hindi reference sample, the native route with `hi` and `Hindi`, catalog voices, Microsoft as the baseline) and prints a table with clarity, length and speed. It has not been run yet.
3. Listen, rate the takes in History, and set the Cast.

## The GitHub build of the FLUX server (added 2026-11-28)
**Why:** compiling `sd-server` with CUDA took about 65 minutes on Colab's 2 CPU cores, and a free session lives only about 1.5 hours, so nearly every session would have started with an hour of waiting. Now GitHub compiles it once, on its own computers, and Colab just downloads the result.

**What exists:**
- Workflow `.github/workflows/build-sd-server.yml`, named "Build sd-server (CUDA, T4)". It runs by hand only (`workflow_dispatch`) with one input, the stable-diffusion.cpp tag (default `master-1111-6874e49`). It uses the container `nvidia/cuda:13.0.3-devel-ubuntu22.04` (CUDA 13.0, the same version that compiled on Colab), clones the source, builds `sd-server` with `-DSD_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=75 -DCMAKE_BUILD_TYPE=Release -DGGML_CUDA_FA=OFF`, packs `bin/*` and any `*.so*` into a `.tgz`, writes a `.sha256`, and publishes both as a release.
- Release `sd-server-master-1111-6874e49` on the repo (public; the program is open-source MIT software) with `sd-server-master-1111-6874e49-sm75-cuda13.tgz` (51 MB) and its checksum file. "sm75" means the T4's GPU architecture (compute capability 7.5), "cuda13" the toolkit.
- `kaggle/flux-server.sh` downloads that file from the release URL `https://github.com/abdulkarimtaji33/videogenerator/releases/download/sd-server-<tag>/sd-server-<tag>-sm75-cuda13.tgz`, unpacks it into `<work>/sd/build`, and checks that it runs. If anything fails, it compiles as before.

**How to run it:** open the repo on GitHub, Actions, "Build sd-server (CUDA, T4)", "Run workflow", keep the tag, press the green button (you must be signed in to GitHub). **Measured:** run #1 on 2026-11-28 finished successfully in about 22 minutes (compile 4 minutes in was at 43%, 17 minutes in at 96%), with no work from anyone; the release file appeared at the end. The first test of the download on a real Colab T4 worked (see Step 1).

**The RTX 4090 version (ordered by the owner on 2026-11-29, NOT BUILT YET):**
- The T4 file is made for architecture 75. A 4090 is Ada (architecture 89). The T4 file carries portable code that a newer card can translate on first start, so it would probably run on a 4090, but with a slow first start and the older code paths: unverified.
- Plan: give the workflow an `arch` input (default 75; 89 for the 4090) so the file name becomes `sd-server-<tag>-sm<arch>-cuda13.tgz` and is added to the same release; run it once with 89 (about 30 to 40 minutes, estimated); make the launcher choose by the GPU's compute capability (`nvidia-smi --query-gpu=compute_cap --format=csv,noheader`: 7.5 gives sm75, 8.9 gives sm89, anything else compiles).
- A possible third file: CUDA 12 with the CUDA runtime linked inside the program, for machines whose installed CUDA or driver is older (Kaggle's is unknown, so the CUDA 13 file may not run there). Not planned in detail.
- Nothing of this can be tested without renting a 4090 (the Hostinger GPU page listed RTX 4090 24 GB at Rs.116 per hour and RTX 5090 at Rs.177 per hour, billed while you hold it; its terms and whether we get a root terminal and outgoing connections are not known). The 4090's speed is also only an estimate: about 6 to 12 s per plain 576x1024 image and 20 to 30 s with references (T4 measured: 29 s and about 90 s), so about 300 to 600 plain images per hour.

## Kaggle as the second GPU (verified 2026-11-29)
Colab's free GPU quota ran out, so the same setup was run on Kaggle ("GPU T4 x2", Internet on, 30 hours per week; the dialog said "You have 30 hours remaining"). **It works, and it needs no compile:** the GitHub release file ran unchanged ("GPU compute capability: 75 ... using the prebuilt server sm75 (no build needed)"), so Kaggle's CUDA and driver accept the CUDA 13 build.

Measured on Kaggle: both T4s are listed; a session shows a 24 hour clock; FLUX models (about 6 GB) took about 5 minutes (about 5 MB/s, slower than Colab); the test image 576x1024 took **14 s** on the server; through the app (the picture travels back through the tunnel) 25 s for the first plain image and 38 s for the second; VoiceStudio's packages (8.6 GB) installed in about 5 minutes; the disk has terabytes free.

How to set it up (all through the browser, once per new notebook):
1. kaggle.com, Create, Notebook. **The editor can open blank**: reload the page and the default code cell appears.
2. Settings, Accelerator, "GPU T4 x2" (a dialog asks to confirm); Internet is already on if the Settings menu says "Turn off internet".
3. Replace the default cell with two `!curl ... -o f.sh` / `-o v.sh` lines (the two launcher scripts). **`!cmd &` does not work on Kaggle** ("Background processes not supported"): start them from a Python cell instead:
   `import subprocess; subprocess.Popen("nohup bash f.sh > /kaggle/working/flux.log 2>&1 &", shell=True, start_new_session=True)` and the same for `v.sh` with `/kaggle/working/vs.log`.
4. Read the logs with a cell such as `!tail -n 5 /kaggle/working/flux.log`. The editor adds an indent after a line that has a loop, so write loops on one line, or remove the indent with Home then Backspace.
5. The addresses are in the logs as `FLUX_PUBLIC_URL=` and `VOICESTUDIO_PUBLIC_URL=`; the voice key is the `VOICESTUDIO_KEY_GENERATED=` line of `vs.log`.

**Bug found and fixed (commit ccfcb39):** when both launchers ran on the same machine, the FLUX launcher's tunnel code killed every Cloudflare tunnel, including VoiceStudio's (it restarted by itself with a new address, 2 minutes in). Each launcher now only touches its own tunnel. The Kaggle session started before the fix still works; its voice address is the last one in the log.

## DONE: one-command start-up with the official Colab CLI (verified 2026-11-29, nobody types a key)
The owner bought **Google AI Plus** (50 Colab compute units a month; the account showed 80 units). Google's own command line `google-colab-cli` (version 0.8.0, Linux and macOS only, so it runs in WSL Ubuntu on this PC) starts a GPU runtime and runs code on it. Tested end to end from nothing: **about 4 minutes** from the command to a working FLUX server, VoiceStudio, both models and five Hindi voices.
- **One-time login:** double-click `scripts/colab-login.cmd`, open the link it prints, approve, paste the code (the owner does this; it is saved in WSL). `colab usage` shows the balance.
- **Start everything:** `powershell -File scripts\gpu-up.ps1 [-Gpu L4|T4|G4|A100|H100] [-Lang hi|ur|en]`. It starts a runtime named `gpu`, runs `kaggle/colab-launch.py` (downloads the two launchers from GitHub and starts them with `Popen(start_new_session=True)`), `kaggle/colab-poll.py` (waits for both public addresses and writes the generated voice key to a file on the runtime), copies that file to `backend/storage/voice-key.txt` with `colab download` (the key is never printed), runs `set-flux-url.js` and `set-voicestudio.js`, then `voice-setup.ts`. The app needs no restart.
- **Stop it:** `powershell -File scripts\gpu-up.ps1 -Stop` (an idle runtime keeps spending units).
- **v2, hardened against every blocker met (2026-11-29).** Always run it as `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\gpu-up.ps1 ...` (a plain shell is blocked by the PC's execution policy). `-Gpu "L4,T4"` is a preference list: each GPU gets 3 tries with 15/45/90 s waits on "Service Unavailable", then the next one; a quota or "no units" answer stops at once; `-MinUnits` (8) refuses to start on a nearly empty balance. The script is **idempotent**: with a live runtime it checks both servers through the app (`backend/scripts/probe.ts`, which uses the app's reachable-address picker) and restarts only the dead one (tested: FLUX killed on the runtime, the second run restarted only FLUX); a runtime that does not answer is released and replaced; "Not Found" on stop means it had already ended. `-Status` changes nothing; `-NoImages` is voice only; `-StopAfterMinutes N` is a hidden safety timer that releases the runtime. Passing network errors (WSL DNS "Temporary failure in name resolution", "Connection was lost", "Max retries exceeded") are retried inside the script, WSL gets four nameservers. If FLUX cannot get a tunnel it is started again twice, then the script goes on with voice only and exits with code 2 (0 = all healthy, 1 = failed) and says so. State is written to `backend/storage/gpu-state.json` (addresses, health, balance; never the key).
- **Tunnels:** both launchers now try Cloudflare's quick tunnel for 45 s, print why it failed (the tail of its log) and fall back to pinggy over ssh, then localhost.run (`TUNNEL_PROVIDERS` reorders them); the two launchers are started 25 s apart because two quick tunnels asked for at the same moment were the likeliest to be refused (the cause of the T4 failure: cloudflared gave no address and the old script only said "retry"). **The fallback providers are written but not yet seen in action:** a session whose log shows "tunnel provider: pinggy" or "localhost.run" is the first real proof.
- **Local services:** `powershell -ExecutionPolicy Bypass -File scripts\ensure-services.ps1 [-Restart]` starts only what is down: MariaDB on 3307 (never 3306), the backend on 4501 (restart after code or .env changes) and the frontend on 4500 (builds it first if needed). `gpu-up.ps1` runs it first.
- **pkill trap on the runtime:** `pkill -f <pattern>` run through a shell kills that shell because its own command line contains the pattern; use the bracket form (`pkill -f '[/]content/f.sh'`) in anything sent to the runtime.
- **Cost:** the **L4 uses 2.33 units an hour** (T4 about 1.2 to 1.8), so 80 units is about 34 hours. The L4 has compute capability 8.9, so it also runs the RTX 4090 build (sm89), now tested on a real sm89 GPU.
- **Measured on the L4:** FLUX test image 5 s on the server (T4: 14 to 29 s); through the app 21 to 27 s, because the 3 MB PNG is downloaded over this PC's slow internet (the tunnel, not the GPU, is the limit now). Voice take about 5 s for 6 s of Hindi.
- **Quirks:** WSL resets its DNS on every start (`scripts/colab-wsl.sh` fixes it each call); `colab exec` stops after 30 s of silence, so long waits use `--timeout`; wsl.exe prints a harmless network warning on stderr.

## (older notes) Automating the start-up (planned; the owner wants it fully automatic)
Free sessions end after about 1.5 hours, so the start-up must be repeatable without a person. Rules: no key is ever typed (the VoiceStudio script makes its own); the Google sign-in is done once by the owner in a dedicated Chrome profile; the script waits for real signals (never fixed delays); it stops and reports on a CAPTCHA or the "usage limits" dialog; it falls back to Kaggle, then to the Microsoft voices and the slow local FLUX.

Page elements found by reading the Colab page (more stable than screen positions, which move when Chrome shows the "started debugging this browser" bar):
- `colab-connect-button`: its `shadowRoot` holds the real button; clicking the inner `colab-toolbar-button` connects. Its text reads `Connect T4`, `Reconnect T4` or `more_horiz Connecting`.
- `colab-run-button` (one per cell, in order), `.cell` (one per cell), `colab-cell-toolbar` (the trash icon deletes the selected cell).
- Menus: Runtime, then "Run all", "Manage sessions" (lists sessions), "Disconnect and delete runtime" (opens a confirmation with a "Yes" button).
- A "Terminal" button at the bottom left opens an xterm panel: click it, type a command, press Return. The terminal is a canvas, so its text is not in the page: type `grep ... /content/vs-run.log | tail` and take a screenshot to read it.
- The FLUX cell's output IS readable as text: lines like `[17:55:17] FLUX_PUBLIC_URL=https://...`; filter by the current hour to skip stale output.
- Dialog "Cannot connect to GPU backend ... usage limits in Colab" with buttons Close and Connect without GPU: stop there; never click the buy button.

## What each file does
| File | Role |
|---|---|
| `kaggle/flux-server.sh` | FLUX launcher (Drive copy, else GitHub release, else compile; models, server, test image, tunnel, heartbeat) |
| `kaggle/voicestudio-server.sh` | VoiceStudio launcher (install, server, generates its own key, tunnel, heartbeat); runs on Colab or Kaggle |
| `.github/workflows/build-sd-server.yml` | Builds the FLUX server program on GitHub and publishes it as a release file |
| `backend/src/providers/fluxLocal.ts` | The app's FLUX client |
| `backend/src/providers/voicestudio.ts` | The app's VoiceStudio client; word timings from VoiceStudio's transcription, falling back to speech span |
| `backend/src/net/reachable.ts`, `httpx.ts` | Pick a Cloudflare address that really answers (see below) |
| `backend/scripts/set-flux-url.js`, `set-voicestudio.js` | Save the new address in the app |
| `backend/scripts/check-gpu.ts`, `flux-bench.ts`, `voice-sample.ts` | Check, measure, and sample |

## Drive cache: what is saved and why only some of it
**Superseded on 2026-11-28:** Drive is not used by the normal start-up any more (the GitHub release replaced the FLUX cache, and VoiceStudio never fitted). The launchers still use Drive if a notebook happens to mount it, and the numbers below explain why VoiceStudio is not cached.

Measured on 2026-11-28:

| Item | Size | Cached? |
|---|---|---|
| FLUX server program and libraries | not measured yet (the build had not finished); the estimate was about 100 MB or a few hundred MB | Yes, if Drive is mounted |
| FLUX models | about 6 GB | No: they re-download in minutes |
| VoiceStudio Python environment (`.venv`) | 8.4 GB | No: too big |
| Python interpreter used by uv | 97 MB | Saved together with the environment only |
| OmniVoice model folder | 4.6 GB (weights 3.3 GB) | No: too big |
| Google Drive | 15 GB, 13 GB used, 2.9 GB free | |

The Drive had only 2.9 GB free, so VoiceStudio is **not** cached: each fresh session costs about 5.5 minutes (4 for packages, 1.5 for the model). The script checks free space before saving and says "not saving ... Drive has N MB free" instead of failing, so if you free about 9 GB on Drive it will start saving the environment by itself.

## Things that went wrong, and the fix
- **A Colab session ends by itself** after about 1.5 to 2 hours ("Runtime disconnected", the page also shows "Saving failed" and the terminal "[disconnected]"). Both tunnels then answer Cloudflare error 530 and a new session starts empty. Start again from Step 1. This is why the start-up should be automated.
- **"You cannot currently connect to a GPU due to usage limits in Colab"** (2026-11-29): the free GPU allowance was used up after a day of repeated sessions. It resets after some hours. Do not buy compute units to get around it; use Kaggle (own free quota, needs a sign-in in the browser) or wait.
- **"Connecting to T4 (Python 3)" or "Allocating runtime" never finishing** (seen twice): Runtime menu, "Disconnect and delete runtime", confirm, reload the page, connect again. Note that this deletes the runtime. Opening "Manage sessions" shows whether a stale session is held.
- **Two tabs of the same notebook** (one yours, one automated) make Colab say "Automatic saving failed. This file was updated remotely or in another tab" and block navigation with a "Leave site?" dialog (the automation had to force it). Keep one tab.
- **The GitHub build looked stuck in the browser** only because the log page is long; the job's steps and the compile percentage are readable from the page text or from GitHub's public API (`/repos/<owner>/<repo>/actions/runs/<id>/jobs`).
- **Cloudflare error 1033** means the tunnel name exists but nothing is connected. It happens when the script that owns the tunnel was stopped (for example by Ctrl+C in the terminal). Restart the script.
- **Terminal says `[disconnected]`**: only the window lost its connection. Close its tab, click Terminal again. The `nohup` job keeps running.
- **Stray keys in the Terminal** (typed by hand or by a browser agent) can stop the script. Never type into the terminal that runs it; use a second terminal window for checks.
- **The FLUX cell looks stuck** after "Build cuda_...": the compile output is going to `build.log`. Run `tail -n 3 /content/flux/build.log` in the Terminal.
- **This PC reached only one of two Cloudflare addresses.** The operating system's name lookup kept returning a dead address while a direct DNS query returned two. `reachable.ts` tests each address and `httpx.ts` uses the one that answers. Node's built-in `fetch` cannot do this, so the tunnels are not called through it.
- **This PC's internet was about 50 KB/s** to GitHub, Hugging Face and PyPI on 2026-11-28, so big downloads (the 2.4 GB model, Python packages) must happen on Colab, which downloads at 25 to 45 MB/s.
- **A Python script that talks to the voice server needs `import "dotenv/config"`** to read the key from `backend/.env`; only the backend server loads it automatically.
- **Browser automation was unreliable at first** (tab groups changed between calls, and the "started debugging this browser" bar shifts the page down about 70 pixels, so clicks land in the wrong place). What worked: refresh the tab list right before each action, address page elements instead of screen positions (see "Automating the start-up"), and read results from the page text with a small script, not screenshots.
- **Secrets:** an AI assistant will not type an API key or password into a web page even when told to. That is why the VoiceStudio script generates its own key. The Drive permission click and any Google or GitHub sign-in are the owner's.
- **Colab terms:** the free tier restricts serving web services and Stable-Diffusion-style use. The owner was told and chose to use it.

## Status (updated 2026-11-29)
- **GitHub build done and used:** release `sd-server-master-1111-6874e49` (T4, CUDA 13, 51 MB) published after a 22-minute run; the Colab FLUX start-up with it took under 2 minutes (see Step 1). The VoiceStudio script was run too: the packages installed and "VoiceStudio is up" appeared (the tunnel address line was not read before the session ended). After that the Colab runtime expired and the free GPU quota ran out (see "Things that went wrong"), so **no GPU server is running now**; the app's saved addresses are dead. Backend, frontend and this project's database (port 3307) are running on this PC.
- **Not done yet:** the RTX 4090 (sm89) build, the automation, a full end-to-end test of everything, the Hindi voice quality (still unsolved), and the final video.
- **Final video:** the owner allowed Veoframe for one complete Hindi video at the very end, after everything is tested (project 14 stays untouched).
- Full state, rules and the ordered task list: `docs/HANDOFF-2026-11-29.md`.

## Earlier status (2026-11-28)
- FLUX build on Colab was still compiling (not finished), so no new FLUX address existed yet.
- VoiceStudio server was running, the OmniVoice model was installed (3.27 GB, 13 files) and its licence accepted. The first three samples were made with the single default voice (Urdu male narrator, Urdu female, Hindi narrator; about 250 s for each of the first two, 13.8 s for the Hindi one): each had only 2 word timings, because no ASR model was installed yet.
- Then: Whisper large-v3 Turbo was installed and five voices were created and saved in the app (`storage/voice-settings.json`). The owner chose **Hindi instead of Urdu**: Hindi is now the default and the only non-English choice in the new-project and channel menus (the backend still supports Urdu for projects 13 and 14).
- Hindi samples with the new voices: `backend/storage/voice-test/narrator-hindi.mp3` and `female-hindi.mp3` (13 to 17 s to make about 6.5 s of speech). Word timings now work (20 and 22 per file). **Not verified:** how the voices sound (nobody has judged them yet) and whether the male and female voices are clearly different to a listener.
- Veoframe video generation stays off (`VEOFRAME_ENABLED=false`) and project 14 stays paused until the owner says otherwise.
