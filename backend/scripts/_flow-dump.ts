import fs from "fs";
import path from "path";
import { chromium } from "playwright-core";

(async () => {
  const dir = path.join(process.cwd(), "storage", "browser-profile", "google-flow");
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: "chrome",
    headless: false,
    viewport: { width: 1500, height: 900 },
    ignoreDefaultArgs: ["--enable-automation"],
    args: ["--disable-blink-features=AutomationControlled"],
  });
  const page = await ctx.newPage();
  const url = JSON.parse(fs.readFileSync("storage/flow-project.json", "utf-8")).url;
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(6000);
  const dump = async (label: string) => {
    const items = await page.evaluate(() =>
      [...document.querySelectorAll("button,[role=button],textarea,input,[role=textbox],[role=switch],[role=checkbox]")]
        .filter((e) => (e as HTMLElement).offsetParent !== null)
        .map((e) => `${e.tagName.toLowerCase()}|${e.getAttribute("role") || ""}|${e.getAttribute("aria-label") || ""}|${(e.textContent || "").trim().slice(0, 30)}|${e.getAttribute("placeholder") || ""}|${e.getAttribute("aria-checked") || ""}`)
    );
    console.log(`=== ${label}\n` + items.join("\n"));
  };
  await dump("bar layout");
  await page.screenshot({ path: "storage/bench/flow-dump-1.png" });
  await ctx.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
