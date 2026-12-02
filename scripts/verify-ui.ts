/**
 * npm run verify:ui
 * Drives the production build in headless Chromium. Expects two servers:
 *   npm start                                  (port 3103, live mode available)
 *   VERCEL=1 npx next start -p 3113            (hosted-style: replay only)
 */
import { readFile } from "node:fs/promises";
import { chromium, type Page } from "playwright";
import { RecordingIndexSchema } from "../src/lib/agent/types";

const base = process.env.BASE_URL ?? "http://localhost:3103";
const hosted = process.env.HOSTED_URL ?? "http://localhost:3113";
const failures: string[] = [];
const check = (ok: boolean, name: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (!ok) failures.push(name);
};
const index = RecordingIndexSchema.parse(JSON.parse(await readFile("public/recordings/index.json", "utf8")));
const errors: string[] = [];
const watch = (page: Page) => {
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
};
const statusIs = (page: Page, values: string[], timeout = 90_000) =>
  page.waitForFunction((v) => v.includes(document.querySelector("[data-testid=run-status]")?.getAttribute("data-status") ?? ""), values, { timeout });
const imageLoaded = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll("img")).every((img) => img.complete && img.naturalWidth > 0));

const browser = await chromium.launch();

// 1. A live run, end to end, from the UI.
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
watch(page);
await page.goto(base);
await page.getByText("Live: headless Chromium on this server").waitFor({ timeout: 20_000 });
check(true, "live mode is offered when Chromium is available");
await page.getByRole("button", { name: "Run agent" }).click();
await page.getByRole("list", { name: "Steps" }).getByRole("button").nth(1).waitFor({ timeout: 60_000 });
check(await imageLoaded(page), "live run streams screenshots while it runs");
await statusIs(page, ["success", "failure", "step_cap", "time_cap", "error", "refused"]);
const liveStatus = await page.getByTestId("run-status").getAttribute("data-status");
check(liveStatus === "success", `live run from the UI reaches the goal (ended ${liveStatus})`);
check((await page.getByRole("article", { name: "Outcome" }).innerText()).includes("1889"), "live run answer is 1889");

// 2. Replay of every recording.
await page.getByRole("button", { name: "replay" }).click();
for (const entry of index) {
  await page.getByRole("button", { name: entry.goal }).click();
  // Wait for this recording (not the previous run) to finish playing.
  await page.waitForFunction(
    ([goal, status, count]) =>
      document.querySelector("[data-testid=goal]")?.textContent?.trim() === goal &&
      document.querySelector("[data-testid=run-status]")?.textContent?.startsWith("recorded") &&
      document.querySelector("[data-testid=run-status]")?.getAttribute("data-status") === status &&
      document.querySelectorAll('ol[aria-label="Steps"] button').length === count,
    [entry.goal, entry.status, entry.steps] as const,
    { timeout: 60_000 },
  );
  const steps = await page.getByRole("list", { name: "Steps" }).getByRole("button").count().catch(() => 0);
  check(steps === entry.steps, `replay "${entry.id}": plays ${entry.steps} steps and ends ${entry.status}`);
  if (entry.steps > 0) check(await imageLoaded(page), `replay "${entry.id}": screenshots load`);
  if (entry.blocked > 0) check(await page.getByText(/^guard: /).first().isVisible(), `replay "${entry.id}": blocked step shows the guard rule`);
  if (entry.id === "mdn-flat-depth") {
    await page.evaluate(() => window.scrollTo(0, 130));
    await page.waitForTimeout(300);
    await page.screenshot({ path: "docs/screenshot.png" });
    await page.screenshot({ path: "docs/verify-full.png", fullPage: true });
  }
  if (entry.id === "goodreads-blocked") {
    await page.getByRole("list", { name: "Steps" }).getByRole("button").nth(1).click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: "docs/verify-blocked.png", fullPage: true });
  }
}
// Scrubbing back hides later steps.
await page.getByRole("button", { name: index[0]!.goal }).click();
await statusIs(page, [index[0]!.status], 60_000);
await page.getByLabel("Step", { exact: true }).fill("0");
check((await page.getByRole("list", { name: "Steps" }).getByRole("button").count()) === 1, "scrubbing to the first step shows only that step");
await page.close();

// 3. Phone width.
const phone = await browser.newPage({ viewport: { width: 380, height: 800 } });
watch(phone);
await phone.goto(base);
await phone.getByRole("button", { name: "replay" }).click();
await phone.getByRole("button", { name: index[0]!.goal }).click();
await statusIs(phone, [index[0]!.status], 60_000);
await phone.waitForTimeout(500);
const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check(overflow <= 0, `no horizontal overflow at 380px (overflow ${overflow}px)`);
if (overflow > 0) {
  console.log(
    await phone.evaluate(() =>
      Array.from(document.querySelectorAll("body *"))
        .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
        .slice(-8)
        .map((el) => `${el.tagName}.${String(el.className).slice(0, 60)} right=${Math.round(el.getBoundingClientRect().right)} :: ${(el.textContent ?? "").slice(0, 40)}`)
        .join("\n"),
    ),
  );
}
await phone.screenshot({ path: "docs/verify-phone.png", fullPage: true });
await phone.close();

// 4. Hosted-style server: live is off, cleanly.
const hostedPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
watch(hostedPage);
await hostedPage.goto(hosted);
await hostedPage.getByText("Replay of recorded real runs").waitFor({ timeout: 20_000 });
check(await hostedPage.getByRole("button", { name: "live" }).isDisabled(), "hosted: the Live switch is disabled");
check(await hostedPage.getByText("Live browsing is off in this hosted deploy").isVisible(), "hosted: the reason is shown");
const refused = await hostedPage.request.post(`${hosted}/api/run`, { data: { goal: "Find the year the Eiffel Tower was completed" } });
check(refused.status() === 503, "hosted: the run endpoint refuses with 503");
await hostedPage.getByRole("button", { name: index[0]!.goal }).click();
await statusIs(hostedPage, [index[0]!.status], 60_000);
check(true, "hosted: replay works");
await hostedPage.close();

check(errors.length === 0, `no console errors${errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""}`);
await browser.close();
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log("\nall browser checks passed");
