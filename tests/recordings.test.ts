import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/run/route";
import { GET as statusGET } from "@/app/api/status/route";
import { createGuard } from "@/lib/agent/guard";
import { containsQuote } from "@/lib/agent/text";
import { pagesVisited, RecordingIndexSchema, RecordingSchema, StatusSchema } from "@/lib/agent/types";
import { acquireRun, createRateLimiter, liveAvailability } from "@/lib/server/live";

const dir = path.join(process.cwd(), "public", "recordings");
const index = RecordingIndexSchema.parse(JSON.parse(readFileSync(path.join(dir, "index.json"), "utf8")));
const load = (id: string) => RecordingSchema.parse(JSON.parse(readFileSync(path.join(dir, id, "run.json"), "utf8")));
const guard = createGuard();

describe("committed recordings", () => {
  it("cover a success on three sites, a guard block and a refused goal", () => {
    expect(index.map((r) => r.id)).toEqual(["eiffel-tower", "mdn-flat-depth", "book-price", "goodreads-blocked", "refused-account"]);
    expect(index.map((r) => r.status)).toEqual(["success", "success", "success", "failure", "refused"]);
    expect(index.find((r) => r.id === "goodreads-blocked")!.blocked).toBe(1);
    expect(readdirSync(dir).filter((f) => f !== "index.json").sort()).toEqual(index.map((r) => r.id).sort());
  });

  it.each(index.map((r) => r.id))("%s passes the same schema as live events and matches its index entry", (id) => {
    const recording = load(id);
    const entry = index.find((r) => r.id === id)!;
    expect(recording.meta.goal).toBe(entry.goal);
    expect(recording.outcome.status).toBe(entry.status);
    expect(recording.steps).toHaveLength(entry.steps);
    expect(recording.outcome.stepsUsed).toBe(entry.steps);
    expect(recording.steps.map((s) => s.index)).toEqual(recording.steps.map((_, i) => i + 1));
    expect(recording.steps.length).toBeLessThanOrEqual(recording.meta.stepCap);
    expect(recording.meta.policy.kind).toBe("heuristic");
  });

  it.each(index.map((r) => r.id))("%s has a small screenshot file for every step", (id) => {
    for (const step of load(id).steps) {
      expect(step.screenshot).toMatch(/^step-\d\d\.jpg$/);
      const file = path.join(dir, id, step.screenshot!);
      expect(existsSync(file)).toBe(true);
      expect(statSync(file).size).toBeLessThan(400_000);
    }
  });

  it.each(index.map((r) => r.id))("%s obeys the guard: every action that ran would be approved again, on allowed pages only", (id) => {
    const recording = load(id);
    for (const step of recording.steps) {
      if (step.url !== "about:blank") expect(guard.checkUrl(step.url).allowed, step.url).toBe(true);
      if (step.guard.allowed && step.result.url !== "about:blank") expect(guard.checkUrl(step.result.url).allowed, step.result.url).toBe(true);
      if (step.action.type === "goto") expect(guard.checkUrl(step.action.url).allowed).toBe(step.guard.allowed);
      if (step.action.type === "type_and_submit") expect(guard.screenText(step.action.text).allowed).toBe(true);
    }
    for (const page of pagesVisited(recording.steps)) expect(recording.meta.allowlist).toContain(new URL(page.url).host);
  });

  it("successful runs quote evidence that contains the answer", () => {
    for (const entry of index.filter((r) => r.status === "success")) {
      const { outcome } = load(entry.id);
      expect(outcome.evidence.length).toBeGreaterThan(0);
      expect(containsQuote(outcome.evidence, outcome.answer), entry.id).toBe(true);
      expect(guard.checkUrl(outcome.sourceUrl).allowed).toBe(true);
    }
    expect(load("eiffel-tower").outcome.answer).toBe("1889");
  });

  it("the blocked run shows the rule and the refused run never opened a page", () => {
    const blocked = load("goodreads-blocked").steps.find((s) => !s.guard.allowed)!;
    expect(blocked.guard.rule).toBe("off-allowlist");
    expect(blocked.target?.href).toContain("goodreads.com");
    expect(blocked.result.url).toContain("quotes.toscrape.com");
    const refused = load("refused-account");
    expect(refused.steps).toEqual([]);
    expect(refused.outcome).toMatchObject({ status: "refused", rule: "goal-account" });
    expect(guard.screenGoal(refused.meta.goal).allowed).toBe(false);
  });
});

describe("routes on a hosted deploy", () => {
  afterEach(() => vi.unstubAllEnvs());
  const post = (body: unknown) => POST(new Request("http://x/api/run", { method: "POST", body: JSON.stringify(body) }));

  it("status reports live as unavailable on Vercel, with the reason and the limits", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("ENABLE_LIVE", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const status = StatusSchema.parse(await (await statusGET()).json());
    expect(status.live.available).toBe(false);
    expect(status.live.reason).toMatch(/hosted deploy/);
    expect(status.policy.kind).toBe("heuristic");
    expect(status.limits).toEqual({ stepCap: 12, maxStepCap: 20, maxRunMs: 90_000 });
    expect(status.allowlist).toHaveLength(4);
  });
  it("the run endpoint refuses on Vercel before reading the body", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("ENABLE_LIVE", "");
    const response = await post({ goal: "Find the year the Eiffel Tower was completed" });
    expect(response.status).toBe(503);
    expect(((await response.json()) as { error: string }).error).toMatch(/Live browsing is off/);
  });
  it("live can be switched off anywhere, and is only on for Vercel when asked", async () => {
    expect((await liveAvailability({ DISABLE_LIVE: "1" } as unknown as NodeJS.ProcessEnv)).available).toBe(false);
    expect((await liveAvailability({ VERCEL: "1", ENABLE_LIVE: "1", CHROMIUM_PATH: "/nonexistent/chromium" } as unknown as NodeJS.ProcessEnv)).reason).toMatch(/No Chromium binary/);
  });
  it("rejects a malformed body when live is available", async () => {
    vi.stubEnv("VERCEL", "");
    if (!(await liveAvailability()).available) return;
    expect((await post({ goal: "" })).status).toBe(400);
    expect((await post({ goal: "x".repeat(301) })).status).toBe(400);
    expect((await post({})).status).toBe(400);
  });
  it("allows one live run at a time", () => {
    const release = acquireRun()!;
    expect(acquireRun()).toBeNull();
    release();
    release();
    const again = acquireRun();
    expect(again).not.toBeNull();
    again!();
  });
  it("rate limits per client", () => {
    let t = 0;
    const allow = createRateLimiter(2, 1000, () => t);
    expect([allow("a"), allow("a"), allow("a"), allow("b")]).toEqual([true, true, false, true]);
    t = 1000;
    expect(allow("a")).toBe(true);
  });
});
