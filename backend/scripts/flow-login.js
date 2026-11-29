// One-time sign-in for the Google Flow worker. Opens the worker's own Chrome profile on Flow and waits until you have signed in
// yourself (the Google password and any consent screen are done by you, never by this project). The session is kept in
// storage/browser-profile/google-flow, which is gitignored.
//   node scripts/flow-login.js
const path = require("path");
const { chromium } = require("playwright-core");

const PROFILE = path.join(__dirname, "..", "storage", "browser-profile", "google-flow");

(async () => {
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: "chrome",
    headless: false,
    viewport: { width: 1200, height: 850 },
    // Google refuses sign-in in browsers that announce they are automated.
    ignoreDefaultArgs: ["--enable-automation", "--disable-extensions", "--disable-component-extensions-with-background-pages"],
    args: ["--disable-blink-features=AutomationControlled"],
  });
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto("https://flow.google.com/", { waitUntil: "domcontentloaded" });
  // Signed in = on flow.google.com and the account button (PLUS badge / Google Account) is there.
  const signedIn = async () => {
    const u = new URL(page.url());
    if (u.hostname !== "flow.google.com") return false;
    return (await page.locator('a[href*="SignOutOptions"], button[aria-label*="Google Account"]').count()) > 0;
  };
  if (!(await signedIn())) {
    console.log("Sign in to Google in the window that just opened (use the account with Google AI Plus). Waiting up to 10 minutes...");
    const t0 = Date.now();
    while (Date.now() - t0 < 10 * 60 * 1000 && !(await signedIn())) await page.waitForTimeout(2000);
    if (!(await signedIn())) throw new Error("not signed in within 10 minutes");
  }
  console.log("Signed in to Flow. URL:", page.url());
  await page.waitForTimeout(2000);
  await ctx.close();
})().catch((e) => {
  console.error("LOGIN FAILED:", e.message);
  process.exit(1);
});
