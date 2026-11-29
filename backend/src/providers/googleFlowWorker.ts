/// <reference lib="dom" />
// (The page.evaluate callbacks below run inside the browser, so they use DOM types.)
// Drives Google Flow (flow.google.com) in the worker's own Chrome profile, separate from the owner's normal Chrome. The owner signs in
// once with `node scripts/flow-login.js`; the session lives in storage/browser-profile/google-flow (gitignored). This class never types
// a password or approves a Google consent screen.
//
// Page facts (mapped by hand in Chrome on 2026-11-29, Google AI Plus account):
//  - A project page has an AGENT panel on the right: textbox "What do you want to create?", button "Add ingredients to the prompt box"
//    (opens an asset picker with "Upload media", which opens a file chooser), button "Start generation" (the send arrow), and a chat
//    "session history" button with "Create new session". The gear in the panel ("Agent settings") has "Confirm before generating"
//    (Always / Never) and "Video defaults" (model, aspect ratio, number of outputs); they are saved per project.
//  - With "Always" the agent asks "...costing 10 credits?" with Approve / Always approve in project / Reject (Veo 3.1 - Lite is 10 credits
//    for an 8 second clip). This worker clicks Approve when it appears.
//  - A new tile (flow-grid-tile-container, aria-label = the clip title, newest first) appears in "All media" as soon as the video starts,
//    with a ".loading-percentage" that counts up (5% -> 34% -> ...). When it disappears and the tile shows an img.thumbnail, the clip is
//    ready. Clicking the tile opens /project/<id>/edit/<clipId>, where the button "Download media" opens a menu: 270p GIF, 720p original
//    size, 1080p upscaled, 4K (upgrade only).
//
// There is NO fixed wait for a clip: it is finished the moment the progress counter goes away, and only called stuck when the percentage
// stops moving for STALL_MS (clips take anywhere from seconds to many minutes).

import fs from "fs";
import os from "os";
import path from "path";
import type { BrowserContext, Locator, Page } from "playwright-core";
import { logger } from "../log";
import { isPlayableVideo } from "../shorts/ffmpeg";
import { fitStartFrame } from "./veoframeWorker";
import { chromeHoldersOf, closeOrphanAutomationChrome } from "./chromeProfile";

const HOME = "https://flow.google.com/";
export const FLOW_PROFILE_DIR = path.join(process.cwd(), "storage", "browser-profile", "google-flow");
const PROJECT_FILE = path.join(process.cwd(), "storage", "flow-project.json");

/** The clip is called stuck when its progress has not moved for this long (not a total time limit). */
const STALL_MS = Number(process.env.FLOW_STALL_SECONDS || 240) * 1000;
/** The agent needs to understand the prompt and start the video before a tile appears. */
const START_MS = Number(process.env.FLOW_START_SECONDS || 240) * 1000;

export interface FlowRequest {
  prompt: string;
  outFile: string;
  /** Image used as the first frame (image-to-video). */
  startFrame?: string;
  aspect: "9:16" | "16:9";
  seconds?: number;
  /** Flow model name in the Video defaults list, e.g. "Veo 3.1 - Lite" (the cheapest). */
  model?: string;
  onStatus?: (message: string) => void;
}

export class FlowSignedOutError extends Error {
  constructor() {
    super("Google Flow is signed out. Run `node scripts/flow-login.js` in backend/ and sign in once.");
    this.name = "FlowSignedOutError";
  }
}

export class FlowProfileBusyError extends Error {
  constructor() {
    super("The Flow browser profile is already open in another Chrome window (for example the one opened with scripts/flow-profile-chrome.cmd or flow-window.js). Close that window, then try again.");
    this.name = "FlowProfileBusyError";
  }
}

let contextPromise: Promise<BrowserContext> | null = null;
let chain: Promise<unknown> = Promise.resolve();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Chrome hands a second launch on the same profile to the window that already owns it and exits: Playwright then reports a closed browser. */
const PROFILE_BUSY = /Opening in existing browser session|ProcessSingleton|profile.*in use|Target page, context or browser has been closed/i;

/** Folders that are only caches (large, rebuilt by Chrome) and the lock files that make Chrome think the copy is in use. */
const SKIP_IN_CLONE = /(^|[\\/])(Cache|Code Cache|GPUCache|GrShaderCache|ShaderCache|DawnCache|Crashpad|BrowserMetrics|component_crx_cache|optimization_guide[^\\/]*|Safe Browsing|CacheStorage|ScriptCache)([\\/]|$)|(SingletonLock|SingletonCookie|SingletonSocket|lockfile|LOCK)$/i;

/** Copies a file by reading it with shared access (Node opens files with read/write/delete sharing), which works for files Chrome keeps open. */
function copyShared(src: string, dst: string): void {
  const inFd = fs.openSync(src, "r");
  try {
    const outFd = fs.openSync(dst, "w");
    try {
      const buf = Buffer.allocUnsafe(1 << 20);
      for (let n = fs.readSync(inFd, buf, 0, buf.length, null); n > 0; n = fs.readSync(inFd, buf, 0, buf.length, null)) fs.writeSync(outFd, buf, 0, n);
    } finally {
      fs.closeSync(outFd);
    }
  } finally {
    fs.closeSync(inFd);
  }
}

/**
 * A working copy of the Flow profile (same Google login, no caches) for the moments when the real profile is open in a window a person is using.
 * Windows protects the cookie key per user, not per folder, so the copy stays signed in. Files Chrome holds exclusively are skipped and counted;
 * the copy is only used when the cookies came across.
 */
function cloneProfile(): string {
  const dst = `${FLOW_PROFILE_DIR}-clone`;
  fs.rmSync(dst, { recursive: true, force: true });
  let copied = 0;
  let skipped = 0;
  const walk = (from: string, to: string) => {
    fs.mkdirSync(to, { recursive: true });
    for (const e of fs.readdirSync(from, { withFileTypes: true })) {
      const s = path.join(from, e.name);
      if (SKIP_IN_CLONE.test(s.slice(FLOW_PROFILE_DIR.length))) continue;
      try {
        if (e.isDirectory()) walk(s, path.join(to, e.name));
        else {
          const d = path.join(to, e.name);
          try {
            fs.copyFileSync(s, d);
          } catch {
            copyShared(s, d); // a file Chrome holds open (the cookie database): read it the way Chrome allows other readers
          }
          copied++;
        }
      } catch {
        skipped++;
      }
    }
  };
  walk(FLOW_PROFILE_DIR, dst);
  const cookies = path.join(dst, "Default", "Network", "Cookies");
  if (!fs.existsSync(cookies) || fs.statSync(cookies).size === 0) throw new Error(`the profile copy has no cookies (${copied} files copied, ${skipped} skipped)`);
  logger.info("flow profile copied", { to: dst, copied, skipped });
  return dst;
}

async function getContext(): Promise<BrowserContext> {
  if (!contextPromise) {
    contextPromise = (async () => {
      // The real profile first (a person may be closing the other window right now: wait FLOW_PROFILE_WAIT_SECONDS, default 20). When it stays
      // in use, work from a copy of it; only when that fails too is the error given up to the caller.
      try {
        return await launchOn(FLOW_PROFILE_DIR, Number(process.env.FLOW_PROFILE_WAIT_SECONDS || 20) * 1000);
      } catch (e) {
        if (!(e instanceof FlowProfileBusyError) || process.env.FLOW_PROFILE_CLONE === "off") throw e;
        logger.warn("flow profile stays open elsewhere: working from a copy of it");
        let dir: string;
        try {
          dir = cloneProfile();
        } catch (ce) {
          logger.error("flow profile copy failed", { error: ce instanceof Error ? ce.message : String(ce) });
          throw e;
        }
        return await launchOn(dir, 0);
      }
    })();
    contextPromise.catch(() => {
      contextPromise = null;
    });
  }
  return contextPromise;
}

async function launchOn(profileDir: string, waitMs: number): Promise<BrowserContext> {
  const { chromium } = await import("playwright-core");
  fs.mkdirSync(profileDir, { recursive: true });
  const t0 = Date.now();
  for (;;) {
    // Look BEFORE launching: a launch on a profile that a window already owns is handed to that window, which opens a blank tab in it every time
    // (sixteen of them appeared in the owner's window). So while someone holds the profile, only wait; launch when nobody does.
    const holders = chromeHoldersOf(profileDir).filter((h) => h.main);
    if (holders.length) {
      const closed = closeOrphanAutomationChrome(profileDir);
      if (closed.length) {
        logger.warn("closed an automation Chrome left behind by an earlier run", { pids: closed.length });
        await sleep(3000);
        continue;
      }
      if (Date.now() - t0 > waitMs) throw new FlowProfileBusyError();
      logger.warn("flow profile is open in another window; waiting (nothing is launched meanwhile)", { byPerson: holders.some((h) => !h.automation) });
      await sleep(15_000);
      continue;
    }
    try {
      const ctx = await chromium.launchPersistentContext(profileDir, {
        channel: "chrome",
        headless: process.env.FLOW_HEADLESS === "true",
        viewport: { width: 1500, height: 900 },
        acceptDownloads: true,
        chromiumSandbox: true,
        // Playwright normally adds "--disable-extensions", which would switch off an extension installed in this profile (Claude in
        // Chrome, so a person can look over the worker's shoulder). Keep extensions on.
        ignoreDefaultArgs: ["--enable-automation", "--disable-extensions", "--disable-component-extensions-with-background-pages"],
        args: ["--hide-crash-restore-bubble", "--disable-blink-features=AutomationControlled"],
      });
      ctx.on("close", () => {
        contextPromise = null;
      });
      return ctx;
    } catch (e) {
      if (!PROFILE_BUSY.test(e instanceof Error ? e.message : String(e))) throw e;
      // An automation window left behind by an earlier run (nothing owns it any more) is closed; a window a person opened never is.
      const closed = closeOrphanAutomationChrome(profileDir);
      if (closed.length) {
        logger.warn("closed an automation Chrome left behind by an earlier run", { pids: closed.length });
        await sleep(3000);
        continue;
      }
      if (Date.now() - t0 > waitMs) throw new FlowProfileBusyError();
      logger.warn("flow profile is open elsewhere; waiting for it to close");
      await sleep(10_000);
    }
  }
}

export async function closeFlowBrowser(): Promise<void> {
  if (!contextPromise) return;
  const p = contextPromise;
  contextPromise = null;
  try {
    await (await p).close();
  } catch {
    /* already closed */
  }
}

function onFlow(page: Page): boolean {
  return new URL(page.url()).hostname === "flow.google.com";
}

async function dismissDialogs(page: Page): Promise<void> {
  // A "what's new" dialog (arrow, then "Get started") can cover the first project; close whatever is there.
  for (let i = 0; i < 3; i++) {
    const next = page.getByRole("button", { name: /^(get started|got it|done|close|skip)$/i }).first();
    if (await next.isVisible().catch(() => false)) {
      await next.click({ timeout: 3000 }).catch(() => undefined);
      await page.waitForTimeout(500);
    } else break;
  }
}

/** Opens the saved project (the one whose defaults are Veo Lite, 9:16, x1) or makes a new one and sets those defaults. */
async function openProject(page: Page, req: FlowRequest): Promise<void> {
  let saved: { url?: string } = {};
  try {
    saved = JSON.parse(fs.readFileSync(PROJECT_FILE, "utf-8"));
  } catch {
    /* none yet */
  }
  if (saved.url) {
    await page.goto(saved.url, { waitUntil: "domcontentloaded" });
    if (!onFlow(page)) throw new FlowSignedOutError();
    const box = promptBox(page);
    if (await box.waitFor({ state: "visible", timeout: 30_000 }).then(() => true).catch(() => false)) {
      await dismissDialogs(page);
      await useSidePanel(page);
      return;
    }
  }
  await page.goto(HOME, { waitUntil: "domcontentloaded" });
  if (!onFlow(page)) throw new FlowSignedOutError();
  await page.getByText("New project", { exact: false }).first().click({ timeout: 30_000 });
  await page.waitForURL(/\/project\//, { timeout: 30_000 });
  await dismissDialogs(page);
  await promptBox(page).waitFor({ state: "visible", timeout: 30_000 });
  await useSidePanel(page);
  await setVideoDefaults(page, req);
  fs.mkdirSync(path.dirname(PROJECT_FILE), { recursive: true });
  fs.writeFileSync(PROJECT_FILE, JSON.stringify({ url: page.url(), model: req.model || "Veo 3.1 - Lite", createdAt: new Date().toISOString() }, null, 2));
}

async function setVideoDefaults(page: Page, req: FlowRequest): Promise<void> {
  await page.getByRole("button", { name: "Agent settings" }).click({ timeout: 10_000 });
  await page.getByText("Video defaults").first().click({ timeout: 10_000 });
  await page.getByText(req.model || "Veo 3.1 - Lite", { exact: true }).first().click({ timeout: 10_000 });
  await page.getByText(req.aspect, { exact: true }).first().click({ timeout: 10_000 });
  await page.getByText("x1", { exact: true }).first().click({ timeout: 10_000 });
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: /back|←/i }).first().click({ timeout: 3000 }).catch(() => undefined);
  await page.keyboard.press("Escape").catch(() => undefined);
}

async function newSession(page: Page): Promise<void> {
  // Each clip gets a fresh agent session, so earlier requests in the chat cannot be repeated by mistake.
  await page.getByRole("button", { name: "Open session history" }).click({ timeout: 10_000 });
  await page.getByText("Create new session").click({ timeout: 10_000 });
  await promptBox(page).waitFor({ state: "visible", timeout: 15_000 });
}

// Only VIDEO tiles count: an uploaded first-frame image also gets a tile (with its own percentage while it uploads).
const tiles = (page: Page): Locator => page.locator("flow-grid-tile-container:has(flow-video-tile)");
const anyTiles = (page: Page): Locator => page.locator("flow-grid-tile-container");
/** The prompt box is called "What do you want to create?" in the side panel and "What's next?" in the bottom bar. */
const promptBox = (page: Page): Locator => page.getByRole("textbox", { name: /what do you want to create\?|what.s next\?/i });

/** The page can show the agent as a bottom bar ("Use side panel" button) or as a side panel; the steps here use the side panel. */
async function useSidePanel(page: Page): Promise<void> {
  const open = page.getByRole("button", { name: "Use side panel" });
  if (await open.isVisible().catch(() => false)) {
    await open.click({ timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(1200);
  }
}

/** Flow's upload of a first frame can stall (seen: a tile stuck at 99% for minutes): each attempt gives up after UPLOAD_WAIT_MS, reloads the page and uploads again. */
const UPLOAD_WAIT_MS = Number(process.env.FLOW_UPLOAD_WAIT_SECONDS || 240) * 1000;

async function attachStartFrame(page: Page, file: string, aspect: "9:16" | "16:9", outDir: string): Promise<void> {
  if (!fs.existsSync(file)) throw new Error(`Start frame not found: ${file}`);
  // Flow pads a first frame whose shape differs from the video with black bars (the app's 2:3 images became 720x1080 inside a 720x1280
  // clip, 100 px of black above and below), so the frame is cropped to exactly the video's shape first, like the Veoframe worker does.
  const fitted = await fitStartFrame(file, aspect, outDir);
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    // Uploaded files are listed in the picker by file name, and every project has a shot-1.png, so upload a copy under a unique name.
    const uniq = `sc${Date.now()}${path.extname(fitted) || ".png"}`;
    const copy = path.join(os.tmpdir(), uniq);
    fs.copyFileSync(fitted, copy);
    try {
      await attachOnce(page, copy, uniq);
      return;
    } catch (e) {
      lastError = e;
      logger.warn("flow first-frame upload did not finish; reloading and uploading again", { attempt, error: e instanceof Error ? e.message.slice(0, 160) : String(e) });
      if (attempt === 2) break;
      await page.keyboard.press("Escape").catch(() => undefined);
      await page.reload({ waitUntil: "domcontentloaded" });
      await promptBox(page).waitFor({ state: "visible", timeout: 60_000 });
      await useSidePanel(page);
      await newSession(page);
    } finally {
      fs.rmSync(copy, { force: true });
    }
  }
  throw lastError instanceof Error ? lastError : new Error("The first-frame image could not be uploaded to Flow.");
}

async function attachOnce(page: Page, copy: string, uniq: string): Promise<void> {
  const picker = page.getByRole("textbox", { name: /search assets/i }).or(page.getByPlaceholder(/search assets/i));
  const openPicker = async () => {
    if (!(await picker.first().isVisible().catch(() => false))) {
      await page.getByRole("button", { name: "Add ingredients to the prompt box" }).click({ timeout: 10_000 });
      await picker.first().waitFor({ state: "visible", timeout: 10_000 });
    }
  };
  await openPicker();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 15_000 }), page.getByText("Upload media").first().click({ timeout: 10_000 })]);
  await chooser.setFiles(copy);
  // The image appears in the picker's list under its unique name. Select it ONCE (selecting again, or typing in the search box again,
  // restarts its preview and turns "Add to prompt" off again), then wait for that button to become enabled and press it.
  const t0 = Date.now();
  await openPicker();
  await picker.first().fill(uniq);
  const item = page.getByText(uniq, { exact: false }).first();
  await item.waitFor({ state: "visible", timeout: UPLOAD_WAIT_MS });
  await item.click({ timeout: 10_000 });
  const add = page.getByRole("button", { name: /add to prompt/i });
  for (;;) {
    if ((await add.isVisible().catch(() => false)) && (await add.isEnabled().catch(() => false))) {
      // The picker can be taller than the browser window, which leaves this button below the visible area where a normal click
      // is refused, so the click is made on the page element itself.
      await add.evaluate((el) => (el as HTMLElement).click());
      break;
    }
    if (Date.now() - t0 > UPLOAD_WAIT_MS) throw new Error(`The first-frame image was not ready to add in Flow's picker after ${Math.round(UPLOAD_WAIT_MS / 1000)} s.`);
    await sleep(500);
  }
  await page.waitForTimeout(800);
}

function agentPrompt(req: FlowRequest): string {
  const secs = req.seconds ?? 8;
  const frame = req.startFrame ? " Use the attached image as the exact first frame of the video." : "";
  return `Generate exactly one new video clip, ${secs} seconds, ${req.aspect === "9:16" ? "vertical 9:16" : "horizontal 16:9"}, with the project's default video model.${frame} Use this exact prompt, unchanged: ${req.prompt}`;
}

/** Sends the prompt, approves the cost question if it appears, and returns once a NEW tile exists. */
async function submit(page: Page, req: FlowRequest, before: number, onStatus?: (m: string) => void): Promise<void> {
  const box = promptBox(page);
  await box.click({ timeout: 10_000 });
  await box.fill(agentPrompt(req));
  await page.getByRole("button", { name: "Start generation" }).click({ timeout: 10_000 });
  onStatus?.("Prompt sent to the Flow agent...");
  let t0 = Date.now();
  let tryAgains = 0;
  while (Date.now() - t0 < START_MS) {
    // The agent sometimes answers "Something went wrong. Please try again." (a server hiccup on Flow's side, seen on shot 5): press its "Try again"
    // button, up to 3 times, and give it a fresh start time each time. Nothing was charged: the video had not started.
    if (await page.getByText(/something went wrong/i).first().isVisible().catch(() => false)) {
      if (tryAgains >= 3) throw new Error('Flow did not start the video: it kept answering "Something went wrong" (3 tries).');
      const again = page.getByRole("button", { name: /^try again$/i }).first();
      if (await again.isVisible().catch(() => false)) {
        tryAgains++;
        logger.warn("flow agent said something went wrong; pressing Try again", { tryAgains });
        await again.evaluate((el) => (el as HTMLElement).click()).catch(() => undefined);
        t0 = Date.now();
        await sleep(4000);
        continue;
      }
    }
    // The cost question: approve it (the cost is the model's price for one clip, shown in the question).
    const approve = page.getByText("Approve", { exact: true }).first();
    if (await approve.isVisible().catch(() => false)) {
      const asked = await page.locator("body").innerText().then((t) => /costing (\d+) credits/i.exec(t)?.[1]).catch(() => undefined);
      logger.info("flow cost question approved", { credits: asked });
      await approve.click({ timeout: 5000 }).catch(() => undefined);
    }
    if ((await tiles(page).count()) > before) return;
    const said = await page.locator("body").innerText().catch(() => "");
    const refusal = /(can't|cannot|unable to|not able to) (generate|create)|violat|blocked|against (our|the) polic|out of credits|not enough credits/i.exec(said);
    if (refusal) throw new Error(`Flow did not start the video: "${refusal[0]}"`);
    await sleep(1500);
  }
  throw new Error(`Flow did not start a video within ${Math.round(START_MS / 1000)} s of the prompt.`);
}

/** Watches the newest tile: done when the progress counter is gone and a thumbnail shows; stuck only when the % stops moving. */
async function waitUntilReady(page: Page, onStatus?: (m: string) => void): Promise<void> {
  let lastPct = -1;
  let lastMove = Date.now();
  for (;;) {
    const tile = tiles(page).first();
    const pctText = await tile.locator(".loading-percentage").first().textContent({ timeout: 2000 }).catch(() => null);
    if (pctText) {
      const pct = parseInt(pctText, 10);
      if (pct !== lastPct) {
        lastPct = pct;
        lastMove = Date.now();
        onStatus?.(`Rendering on Flow: ${pct}%`);
      }
    } else if (await tile.locator("img.thumbnail").first().isVisible().catch(() => false)) {
      return;
    } else {
      const text = (await tile.innerText().catch(() => "")).toLowerCase();
      if (/fail|error|couldn.?t|try again/.test(text)) throw new Error(`Flow reports the clip failed: ${text.slice(0, 160)}`);
    }
    if (Date.now() - lastMove > STALL_MS) throw new Error(`Flow's progress has not moved for ${Math.round(STALL_MS / 1000)} s (stuck at ${lastPct}%).`);
    await sleep(2000);
  }
}

/**
 * Downloads a finished clip as 720p. Flow prepares the file on its side and says "Downloading your video..." meanwhile; when Flow is busy that can take
 * minutes, and reloading the page only restarts the preparation, so the first wait is long (FLOW_DOWNLOAD_WAIT_SECONDS, default 480) and the page is
 * reloaded just once for a second, shorter wait. The clip exists (and was paid for) either way: a failure here never makes a new clip.
 */
async function downloadClip(page: Page, outFile: string, tile: Locator = tiles(page).first()): Promise<void> {
  await tile.click({ timeout: 10_000 });
  await page.waitForURL(/\/edit\//, { timeout: 30_000 });
  const editUrl = page.url();
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const waits = [Number(process.env.FLOW_DOWNLOAD_WAIT_SECONDS || 480) * 1000, 300_000];
  for (let attempt = 0; attempt < waits.length; attempt++) {
    try {
      await page.getByRole("button", { name: "Download media" }).click({ timeout: 15_000 });
      const [download] = await Promise.all([page.waitForEvent("download", { timeout: waits[attempt] }), page.getByText("720p", { exact: false }).first().click({ timeout: 10_000 })]);
      // Saved under a temporary name and moved into place only when it really plays.
      const tmp = `${outFile}.part`;
      fs.rmSync(tmp, { force: true });
      await download.saveAs(tmp);
      const size = fs.statSync(tmp).size;
      if (size < 50_000 || !(await isPlayableVideo(tmp))) {
        fs.rmSync(tmp, { force: true });
        throw new Error(`The Flow download looks incomplete (${size} bytes, not a playable video).`);
      }
      fs.renameSync(tmp, outFile);
      return;
    } catch (e) {
      if (attempt === waits.length - 1) throw new Error(`Flow's download failed (the clip itself exists in the Flow project): ${e instanceof Error ? e.message.slice(0, 160) : String(e)}`);
      logger.warn("flow download did not start in time; reloading the clip page once and asking again", { attempt: attempt + 1 });
      await page.keyboard.press("Escape").catch(() => undefined);
      await page.goto(editUrl, { waitUntil: "domcontentloaded" });
      await sleep(4000);
    }
  }
}

/**
 * Rescue: downloads a clip that Flow already made (its title is shown on the tile) without making a new one. Used when a download failed after the
 * clip was generated and paid for. Returns the file; the caller records it on the shot.
 */
export async function downloadExistingClip(titlePattern: RegExp, outFile: string): Promise<string> {
  const ctx = await getContext();
  const page = await ctx.newPage();
  try {
    await openProject(page, { prompt: "", outFile, aspect: "9:16" });
    await page.waitForTimeout(3000);
    const all = tiles(page);
    const n = await all.count();
    for (let i = 0; i < n; i++) {
      const label = (await all.nth(i).getAttribute("aria-label").catch(() => null)) ?? "";
      if (titlePattern.test(label)) {
        await downloadClip(page, outFile, all.nth(i));
        return outFile;
      }
    }
    throw new Error(`No clip titled like ${titlePattern} in the Flow project (${n} clips there).`);
  } finally {
    await page.close().catch(() => undefined);
  }
}

async function runOne(req: FlowRequest): Promise<{ file: string }> {
  const ctx = await getContext();
  const page = await ctx.newPage();
  try {
    req.onStatus?.("Opening Google Flow...");
    await openProject(page, req);
    await newSession(page);
    if (req.startFrame) await attachStartFrame(page, req.startFrame, req.aspect, path.dirname(req.outFile));
    const before = await tiles(page).count();
    await submit(page, req, before, req.onStatus);
    logger.info("flow started", { aspect: req.aspect, startFrame: Boolean(req.startFrame) });
    await waitUntilReady(page, req.onStatus);
    req.onStatus?.("Downloading the clip...");
    await downloadClip(page, req.outFile);
    logger.info("flow downloaded", { file: req.outFile });
    return { file: req.outFile };
  } catch (e) {
    const shot = path.join(path.dirname(req.outFile), `flow-error-${Date.now()}.png`);
    fs.mkdirSync(path.dirname(shot), { recursive: true });
    await page.screenshot({ path: shot }).catch(() => undefined);
    logger.error("flow failed", { error: e instanceof Error ? e.message : String(e), screenshot: shot });
    throw e;
  } finally {
    await page.close().catch(() => undefined);
  }
}

/** Errors that retrying cannot fix (and that must not spend more credits): signed out, profile busy, refusals, no credits. */
const FINAL_ERROR = /signed out|profile is already open|Flow's download failed|did not start the video: "|not enough credits|out of credits|violat|polic/i;
/** Errors that come from a moment's trouble (the page, the network, a stalled render): one fresh attempt is worth it. */
const TRANSIENT_ERROR = /did not start a video|audio generation failed|progress has not moved|download looks incomplete|did not appear in Flow|not ready to add in Flow|Timeout|Target (page|closed)|net::|Navigation|ERR_/i;

/** Makes one clip on Google Flow. Calls are serialized: one clip at a time in the browser. A temporary failure is retried on a fresh browser
 * (FLOW_CLIP_RETRIES, default 1: Flow does not charge for a failed generation, but a stalled one may already have been charged). */
export function generateOnFlow(req: FlowRequest): Promise<{ file: string }> {
  const run = chain.then(async () => {
    // Every generation costs credits: a clip file for this very shot that was made a moment ago and plays is returned instead of making it again
    // (two overlapping jobs once made shots 5 and 6 twice). To redo a clip on purpose, delete its file first (or set FLOW_REUSE_MINUTES=0).
    const reuseMs = Number(process.env.FLOW_REUSE_MINUTES ?? 30) * 60_000;
    try {
      if (reuseMs > 0 && fs.existsSync(req.outFile) && Date.now() - fs.statSync(req.outFile).mtimeMs < reuseMs && (await isPlayableVideo(req.outFile))) {
        logger.warn("flow clip already made a moment ago: reusing it, no new generation", { file: req.outFile });
        return { file: req.outFile };
      }
    } catch {
      /* fall through to a normal run */
    }
    const retries = Number(process.env.FLOW_CLIP_RETRIES ?? 1);
    for (let attempt = 0; ; attempt++) {
      try {
        return await runOne(req);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const retryable = attempt < retries && !(e instanceof FlowSignedOutError) && !(e instanceof FlowProfileBusyError) && !FINAL_ERROR.test(msg) && TRANSIENT_ERROR.test(msg);
        if (!retryable) throw e;
        logger.warn("flow clip failed, trying once more on a fresh browser", { error: msg.slice(0, 200), attempt: attempt + 1 });
        await closeFlowBrowser();
        await sleep(5000);
      }
    }
  });
  chain = run.catch(() => undefined);
  return run;
}
