// Opens the Flow worker's own Chrome window (its signed-in profile) on the Flow project and leaves it open, so a person (or Claude in
// Chrome) can look at it. Close the window or press Ctrl+C to end.   node scripts/flow-window.js
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

(async () => {
  const dir = path.join(__dirname, "..", "storage", "browser-profile", "google-flow");
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: "chrome",
    headless: false,
    viewport: null,
    chromiumSandbox: true, // without this Playwright adds --no-sandbox and Chrome shows a warning bar
    // Playwright starts Chrome with extensions switched off ("--disable-extensions"); allow them here so an extension (Claude in Chrome)
    // can be installed into this profile.
    ignoreDefaultArgs: ["--enable-automation", "--disable-extensions", "--disable-component-extensions-with-background-pages"],
    args: ["--disable-blink-features=AutomationControlled", "--start-maximized"],
  });
  let url = "https://flow.google.com/";
  try {
    url = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "storage", "flow-project.json"), "utf-8")).url || url;
  } catch {
    /* no project yet */
  }
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto(url, { waitUntil: "domcontentloaded" });
  console.log("Window open on", url, "- close the window to finish.");
  await new Promise((resolve) => ctx.on("close", resolve));
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
