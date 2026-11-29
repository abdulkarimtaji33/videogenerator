# Better videos + live progress + self-healing automation

## Context
**Project 16** passed all 17 QA checks, but a Claude Code review of the video found it plays like a slideshow. The owner agrees with every finding.
- **Pacing:** it is 47 s long, made of 6 shots of 8 s each, and speech fills only about 45 % of that time.
- **Hook:** the opening is weak.
- **Lip sync:** mouths do not move with the voices.
- **Consistency:** characters and the lantern change between shots.
- **Story:** the warning comes after the wish, and the ending is a lecture.
- **Known faults shipped:** "JAADUI JAADUI" and a caption that does not match the voice. The plan review had found both, and they went out anyway.
- **Sound:** the music is a drone.
- **Captions:** they are flat.
- **Picture:** it is soft, at 720p.
- **Metadata:** it is weak.

The owner also wants:
- real progress with percentages for every step;
- handling for every blocker met so far and any likely future one;
- each clip's voice, word timings and captions made while the other clips are still being made.

**Part A** fixes the video quality, in the review's order of work. **Part B** covers progress, the parallel work, and resilience. Every change goes into the app, so all future videos improve, not only project 16.

---

# Part A: video quality (from the project-16 review)

## A1. Pacing: no dead air, faster cuts (review items 1 and 2)
**Measure first.**
- A script reads every `work/words-shot-*.json` and `narr-*.mp3` of projects 15 and 16, and prints the words per second for each voice and language.
- The review estimates about 3.5 words/s for VoiceStudio Hindi, against about 2.1 for Edge.
- The script goes in `backend/scripts/speech-rate.ts`.

**Word limit from the measured rate** (`backend/src/script/localize.ts:21`).
- `maxSpokenWords(lang)` becomes `maxSpokenWords(lang, provider)`:
  - limit = floor(rate × (clip seconds − delay − 0.6) × 0.9);
  - rates are kept per provider in `voice/settings.ts`, with defaults from the measurement;
  - the expected limit is about 22–25 for VoiceStudio Hindi.
- Callers to update: `nichePipeline.ts:444` and `:515`, and `cli/relocalize.ts`.
- The script prompt (`prompts.ts`) asks for two short lines of dialogue per shot when the limit allows it.

**Clip length follows the speech** (`projectVideo.ts planFromProject`, `shorts/narrate.ts`).
- After narration, each clip's planned seconds become `clamp(speech + delay + 0.6, 2.5, clip length)`.
- The unused tail is trimmed. `assemble.ts` already trims with `-t secs`, and the edit plan is built after narration, so it uses the new lengths.
- A shot with no speech keeps a minimum of 2.5 s.
- `qa.ts` gets a new check: speech must cover at least 70 % of the runtime.

**More cuts.** For a shot longer than 5 s after trimming, the director (`edit/director.ts`) adds a second picture inside it, using the first option available:
1. a cut to a punch-in crop of a different region of the same clip, such as the listener's face (no cost);
2. the shot's still image with a Ken Burns move (`media/clips.ts kenBurns`, no cost).

A test checks whether Flow can make 4 s clips, which would also save credits. It costs one clip of credits and needs the owner's OK. If 4 s works, `CLIP_SECONDS` becomes an option.

**Hook = first dramatic moment** (`hooks/engine.ts`, story-aware since `isStoryNiche`).
- For story niches, the hook line is the story's turning point said in the third person, for example "Bholu wished for sweets… and then this happened."
- A question to the viewer is not allowed as the hook.
- The hook visual must show a named character moving in the first frame.
- `buildEditPlan` adds a big on-screen hook word in the first 1 s, using the caption style.
- The `deterministicIssues` in `planReview.ts` flag:
  - a hook that is a viewer question in a story niche;
  - a shot 1 with no character anchor.

## A2. Image and clip prompts follow the brief's style; object anchors (review item 4)
**Look of each image** (`prompts.ts:213 lookOf`, `:238 shotImagePrompt`, `:216 anchorImagePrompt`, the `:295`/`:334` "photorealistic" text).
- `lookOf(brief)` comes from the styleBible:
  - "3D animated" or "Pixar-like" gives a 3D animated feature-film look;
  - "anime" keeps the anime look;
  - only a live-action brief gets "photoreal".
- Every hard-coded "photoreal" and "photorealistic" is replaced with `lookOf(brief)`.
- The fallback styleBible in `projectVideo.ts:100` and the thumbnail prompt at `:128` change in the same way.

**Anchor kinds.**
- The brief schema (`BriefSchema` in `nichePipeline.ts`) gains `kind: character | creature | robot | object | place` and `scale` (for example "palm-sized, fits in a child's hand").
- The brief prompt asks for both.
- For an object anchor, `anchorImagePrompt` draws "a product-style shot of one object on a neutral background", not "a full-body photograph of one character".
- For a robot anchor, it adds "mechanical robot, NOT a human, no human face, no skin".
- Every shot prompt that includes the anchor repeats the scale line and the locked features.

**Anchor check by vision** (the owner agreed to this review finding).
- This is a new step after the anchor images and before any shot image. It is separate from the plan review, which stays text-only.
- The step is `src/images/anchorCheck.ts`. Gemini vision gets each anchor image plus its locked features and kind, and answers matches yes/no with the reasons, for example "has a human face".
- On a "no", it makes the image again once with the reason added as a "must not" line.
- If the second image also fails, the run continues and the issue is shown on the page.
- It is switched by `ANCHOR_CHECK=on` in `.env`.

## A3. Deterministic fixes in code, plus a gate (review item 6)
**Fixed in code** (`script/planReview.ts`).
- This runs before and after the model's review. Fixes to apply:
  - a word repeated next to itself in a caption or spoken line, such as "JAADUI JAADUI", is removed;
  - a Roman caption that does not match its spoken line is rebuilt with the same transliteration the localiser uses (`script/localize.ts`);
  - a caption with a different word count is aligned to the spoken words.
- These also go into `deterministicIssues`, so they are recorded and counted as fixed.

**Gate.**
- New setting `PLAN_REVIEW_GATE=block|mark`, default `block`.
- `block`: if a "fix" issue remains after the regenerate loop, the project stops at stage `plan needs fixes` and lists the issues. No paid clip is made. It can be continued from the page ("Continue anyway" / "Rewrite").
- `mark`: the video continues, and the project and the QA report show the issues.
- `nichePipeline.ts` step 6b checks the review result before `enqueueVideoOnce`.

## A4. Story rules (review item 5)
**`prompts.ts STORY_RULES` and `storyStructure`:**
- A warning or rule comes before the action it warns about, and set-ups come before payoffs.
- The twist must be an action shot whose cause is visible, never a static close-up. Numbers in the line must match the picture ("thousands" means a crowd).
- The last shot is a visual payoff or a joke, never a moral line ("the best wishes…" is not allowed).
- No effect may hide the main characters for more than 1.5 s.
- Each beat has one clear action.

**`planReview.ts storyCheck`** gets new checks:
- warning before wish, and set-up before payoff;
- the twist is shown, not told;
- the ending has no moral summary;
- picture numbers match the line.

**`deterministicIssues`** flags the last spoken line when it matches moral patterns (en/hi/ur word lists: "lesson", "seekh", "sabak", "the best … is").

## A5. Lip sync and voices (review item 3), in steps
1. **Framing (cheap, now).**
   - The story prompt tells the model to frame a speaking character so the mouth is small or not visible: an over-the-shoulder shot, from behind, or a cut to the listener.
   - Narrator lines add "characters' mouths closed, not talking" to the video prompt.
   - A shot whose speaker is a character uses "listener reaction" framing when no lip-sync is available.
2. **Veo speech for dialogue shots (test).**
   - In the Flow worker, a dialogue shot can ask Veo to speak the line itself (`dialogue_mode=veo`), with the voice described. VoiceStudio stays for the narrator.
   - It is tested on 2 shots, which costs 20 credits and needs the owner's OK.
   - The comparison covers lip-sync quality, Hindi pronunciation, and voice consistency between shots.
   - If it wins, it is turned on per project.
3. **Lip-sync on the GPU (later).**
   - After assembly, a Colab lip-sync model (for example LatentSync or MuseTalk, to be checked for 9:16, cartoon faces and the L4/T4 limits) runs on dialogue shots only.
   - It becomes an optional step with a server script like `kaggle/flux-server.sh`.

## A6. Sound (review item 7)
- Real royalty-free music beds (3–5 per mood: playful, magical, tense, warm) and SFX go in `backend/assets/audio/`, each listed in `SOURCES.md` with its licence.
  - New SFX categories: `magic_wish`, `sparkle`, `frog`/`animal`, `pop`, `giggle`, plus category matching by shot keywords in `edit/audioLib.ts` and `director.ts`.
  - The files come only from CC0 or royalty-free sources such as Pixabay or freesound CC0, and the downloads need the owner's OK.
- The director picks the music by the brief's tone.
- **The ending:** no 3 s fade to silence (`edit/filters.ts:241 MUSIC_FADE_OUT_S`). For Shorts, the video ends on the last word plus 0.4 s, with a short music tail, so the replay loops cleanly. The `end_clean` QA check is adjusted to match.

## A7. Captions (review item 8)
- `shorts/captions.ts` highlights the word being spoken (ASS karaoke `\k` timings per word), not the pre-picked keyword. The keyword keeps a colour accent only when it is the spoken word.
- **Position per shot:**
  - the director picks top, middle or bottom from where the subject is in the shot image;
  - the subject position comes from a cheap Gemini vision call per shot image (it returns the subject's bounding box), cached in `shots`;
  - the position is always kept inside the Shorts safe zone, and the `caption_safe_zone` QA check accepts all three positions.

## A8. Picture (review item 9)
- **Flow download:** a test of the "1080p upscaled" option in `googleFlowWorker.ts downloadClip` (:436–449), checking its cost and time with Claude in Chrome. If it is free, it becomes `FLOW_DOWNLOAD=1080p` with 720p as the fallback.
- **Camera moves:**
  - each script shot has a required `camera` field (push-in, tracking, orbit, crane, handheld, static for comedy timing);
  - `buildVideoPrompt` uses that field instead of the fixed "slow push-in" fallback;
  - no two shots in a row get the same move.

## A9. Metadata (review item 10)
`seo/seo.ts`, for Hindi and Urdu projects:
- a native-script line first in the description, plus Hinglish and Hindi tags;
- the title is native or Hinglish for those languages, with the English title kept as an alternative;
- no "shocking", "insane" or "you won't believe" in story niches; the plan review flags them.

---

# Part B: progress, per-clip parallel work, resilience

## B1. Progress model
**Migration `010_progress.js`:**
- `projects.stage` becomes `VARCHAR(160)`. Today it is 24 characters, and "video ready, QA flagged problems" does not fit.
- A new `projects.progress_json MEDIUMTEXT`.
- A new table `step_timings(step, units, ms, provider, project_id, created_at)` for time-left estimates.

**Tracker** (`backend/src/progress/tracker.ts`). The calls:
- `begin`, `tick`, `end`;
- `event(level, text)`, keeping the last 60 events;
- `attention(text, action)`, shown as a "Needs you" card.

It keeps the state in memory and writes it to the database at most every 2 s, and always when a step begins or ends. The time left comes from the median per-unit time of the last 10 runs, or from the live rate when the step reports its own %.

**Steps:**
- **Plan:** brief, facts, hook, seo, script (rewrite n), review, translating, plan review, anchors n/N, anchor check, shot images n/N.
- **Video:** voice check, clips n/N plus the live Flow %, narration n/N, clip prep n/N, edit plan, picture, loudness, final encode %, graphics, QA, thumbnails.

**Where progress is reported:**
- **Plan stages:** the existing `setStage` calls in `nichePipeline.ts`, plus the `mapWithConcurrency` callbacks for images.
- **Flow clips:** an `onProgress` option on `googleFlowWorker.ts`, which already reads `.loading-percentage`. It is passed through `providers/clips.ts` and `pipeline.ts runShotVideo`.
- **Narration:** the line loop.
- **Assembly:** each `lap()` in `assemble.ts` and `assembleEdit.ts`.
- **Encode %:** `shorts/ffmpeg.ts ff()` gets `-progress pipe:1` and reports `out_time_ms` against the planned length.

**API:**
- `projectView` (`routes/projects.ts:119`) adds the parsed `progress`, `qaReport` and `planReview`.
- A light `GET /api/projects/:id/progress` endpoint.
- Polling stays as it is today (2 s while active); there is no SSE.

**Frontend:** `components/ProgressPanel.tsx` replaces the slim bar on `app/projects/[id]/page.tsx`.
- An overall % with the time left, and a step list with per-step bars, n/N, notes and durations.
- An events drawer and the "Needs you" card.
- Shot-card chips: clip ✓, voice ✓, prep ✓, with ▶ previews of the clip and the narration mp3.
- QA report and plan review panels.
- Unknown stage strings can no longer break the page.

## B2. Per-clip parallel work (`projectVideo.ts`)
Three lanes run in one job:
- **Voice lane.**
  - It starts right after the voice check, because narration needs only the text.
  - The work moves to `narrateOne(clip)`, with a per-clip hash replacing the global `narration-hash.json`.
  - One line runs at a time, because the GPU is shared.
- **Clip lane.**
  - Flow makes one clip at a time, as today.
  - A shot with `continues_previous` still waits for the previous clip.
- **Prep lane.**
  - It starts when both clip K and line K exist.
  - It works out the trimmed seconds (A1), then builds `n-`, `amb-`, `ns-` and `nw-` for that shot through a `prepClip(K)` helper split out of `buildShort`'s loop.
  - `buildShort` reuses those files when they are newer than their inputs.
- **Thumbnails** start once the images exist.
- **Barrier:** the edit plan, picture, loudness, encode, QA and thumbnails wait for all lanes.
- **Failures:** a failure stops only that lane's item and is recorded as an event. For example, if VoiceStudio is down, the voice lane waits while clips go on.
- **After a restart:** every lane skips files that already exist and play. With the 30-minute reuse guard, no paid clip is made twice.

## B3. Resilience (`backend/src/resilience/`)
Shared helpers:
- `withRetry(kind, fn)` with a policy per kind of call;
- a stall watchdog per step (Flow 12 min, encode 10 min, TTS 5 min) that aborts the attempt and retries it;
- `needsOwner(text, action)`, which pauses only its lane and waits until the condition clears.

| Blocker | Handling |
|---|---|
| L4 not available, T4 slow, the Colab runtime ending | `gpu-up.ps1` already falls back and keeps the runtime alive. The backend auto-starts it (`GPU_AUTOSTART=on`) when VoiceStudio or FLUX is down. Below 5 units left, the page asks for the owner. |
| The tunnel address changes (Pinggy lasts 60 min, Cloudflare refusals, a "None" address) | The address is read again before each call. An expired address restarts the tunnel. |
| VoiceStudio or FLUX down mid-run | That lane pauses and the others continue. An optional Edge fallback (`VOICE_FALLBACK=edge`) is off by default. |
| Flow errors, stuck upload or download, stuck picker | The existing handling stays, and each case becomes an event. The window size is fixed at launch. |
| The Flow profile is busy, Flow is signed out, or a Cloudflare challenge appears | The page asks the owner. No credits are spent and nothing is clicked. |
| The Flow page has changed (a selector is missing) | A screenshot is saved to `storage/logs` and the owner is asked. No blind retries, since those burn credits. |
| Credits run out (the daily `FLOW_CREDITS_PER_DAY` limit or the account) | Credits are checked before each clip. When they run out, the clip lane pauses until the daily reset and the page shows the time. |
| Duplicate jobs | Already handled by `enqueueVideoOnce` and the reuse guard. A per-project `GET_LOCK` is added. |
| A restart or an internet drop | Job recovery plus the file-based skips. Each wait is shown as a waiting step. |
| Gemini 429, quota errors, bad JSON | Backoff, then the fallback model, then a clear failure. |
| A full disk (E: has 3–5 GB free) | Free space is checked before images, clips and assembly. When it is short, old `work/` files are cleaned, then the owner is asked. Big temporary files go on C:. |
| A corrupt or short clip, black bars | Duration and aspect are checked after download. The clip is downloaded again, never made again, then cropped. |
| A QA failure | Automatic fixes where possible (loudness, captions). Otherwise the video is marked "QA flagged" with the reasons. |
| MariaDB on 3307 down | Progress stays in memory and is retried, and the worker pauses claiming jobs. Port 3306 is never touched. |
| Something new and unknown | The step fails with the message and the last 20 log lines. One retry runs if the error looks transient, otherwise the page asks the owner. |

---

# Phases (each ends with tests, a real check, a commit)
1. **A1 pacing and hook:** the speech-rate script, the rate-based word limit, trimming clips to the speech, the second cut, the story hook, the QA speech-coverage check.
2. **A2 prompts:** `lookOf` from the brief, anchor kinds and scale, the robot rule, the anchor vision check.
3. **A3 + A4:** deterministic caption fixes, the plan-review gate, the story rules and checks.
4. **B1 progress:** the migration, the tracker, its wiring, the API, and the frontend panel.
5. **B2 lanes and B3 resilience.**
6. **A7 captions, A8 camera, A9 SEO, A6 sound.** The sound step needs the owner's OK for the music and SFX downloads.
7. **A5 voices:** the framing rules now; the Veo-dialogue test and the 4 s and 1080p Flow tests together, after the owner OKs about 30–40 credits; lip-sync on the GPU as its own follow-up.
8. **Docs:** the handoff and Colab docs, and STATUS.

# Critical files
- **Changed:**
  - `src/prompts.ts`
  - `src/script/localize.ts`
  - `src/script/planReview.ts`
  - `src/hooks/engine.ts`
  - `src/nichePipeline.ts`
  - `src/projectVideo.ts`
  - `src/shorts/{narrate,assemble,assembleEdit,captions,qa,ffmpeg}.ts`
  - `src/edit/{director,filters,audioLib}.ts`
  - `src/seo/seo.ts`
  - `src/providers/{googleFlowWorker,clips}.ts`
  - `src/pipeline.ts`
  - `src/routes/projects.ts`
  - `src/jobs/queue.ts`
  - `src/voice/settings.ts`
  - `frontend/src/app/projects/[id]/page.tsx`
  - `frontend/src/components/ShotCard.tsx`
- **New:**
  - `db/migrations/010_progress.js`
  - `src/progress/tracker.ts`
  - `src/resilience/*`
  - `src/images/anchorCheck.ts`
  - `scripts/speech-rate.ts`
  - `frontend/src/components/ProgressPanel.tsx`
  - tests in `backend/test/`

# Verification
**Unit tests** (real files):
- the rate-based word limit;
- clip trimming to the speech;
- the duplicate-word and caption-mismatch fixes;
- the gate stopping the video;
- the moral-ending and viewer-question hook flags;
- the `lookOf` choice from the styleBible;
- the object and robot anchor prompts;
- the karaoke caption timings;
- the tracker estimate and throttling;
- the per-clip narration hash;
- reuse in `prepClip`;
- the watchdog.

**Builds:** backend `tsc` and vitest (MariaDB 3307), frontend `tsc` and `next build`.

**Plan-only check (free):** rerun the project-16 idea with `run_mode=plan`.
- No photoreal human-faced robot, and a palm-sized object lantern that passes the anchor check.
- The warning comes before the wish, and the last line is not a moral.
- No "JAADUI JAADUI".
- Words per shot are close to the new limit.
- The hook is a character in action.

**Real video (credits):** one new Hindi story Short, made end to end.
- The project page must show rising percentages with a time left, and voice chips turning green while later clips are still being made.
- The final video is checked against the review's points:
  - speech covers at least 70 % of the runtime;
  - a cut at least every 4 s;
  - the speaking word is highlighted;
  - no fade to silence at the end;
  - QA passes.
- The same Claude-app review prompt is run on the new video to compare with project 16.

**Failure drills (no credits):**
- stop VoiceStudio mid-run;
- restart the backend mid-run, after which no clip may be made again;
- fill the disk limit;
- open the Flow profile by hand.
