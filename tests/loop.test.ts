import { describe, expect, it, vi } from "vitest";
import { createGuard } from "@/lib/agent/guard";
import { createHeuristicPolicy } from "@/lib/agent/heuristic";
import { runAgent, type RunOptions } from "@/lib/agent/loop";
import type { Policy } from "@/lib/agent/policy";
import { pagesVisited, RunEventSchema, type Decision } from "@/lib/agent/types";
import { button, collector, FakeBrowser, field, link, obs } from "./helpers";

const WIKI = "https://en.wikipedia.org";
const site = () => ({
  home: {
    observation: obs({
      url: `${WIKI}/wiki/Main_Page`,
      elements: [field(0, { inputType: "search", name: "search" }), link(1, "Log in", `${WIKI}/wiki/Special:UserLogin`), link(2, "Lighthouse", `${WIKI}/wiki/Lighthouse`)],
    }),
    next: { "type:Pharos lighthouse built": "results", "click:2": "lighthouse" },
  },
  results: {
    observation: obs({
      url: `${WIKI}/w/index.php?search=Pharos+lighthouse+built`,
      title: "Search results",
      heading: "Search results",
      text: "Pharos lighthouse built 1 result",
      elements: [link(0, "Pharos Lighthouse", `${WIKI}/wiki/Pharos`), link(1, "Create account", `${WIKI}/wiki/Special:CreateAccount`)],
    }),
    next: { "click:0": "pharos" },
  },
  pharos: {
    observation: obs({ url: `${WIKI}/wiki/Pharos`, title: "Pharos Lighthouse - Wikipedia", heading: "Pharos Lighthouse", text: "The Pharos Lighthouse was built in 1840 by the harbour board. It is painted white." }),
  },
  lighthouse: { observation: obs({ url: `${WIKI}/wiki/Lighthouse`, title: "Lighthouse", heading: "Lighthouse", text: "A lighthouse is a tower." }) },
  offsite: { observation: obs({ url: "https://evil.example/landing", title: "Elsewhere", heading: "Elsewhere" }) },
});

const scripted = (decisions: Decision[]): Policy => {
  let i = 0;
  return { info: { kind: "heuristic", label: "scripted test policy" }, decide: vi.fn(async () => decisions[Math.min(i++, decisions.length - 1)]!) };
};
const finishOk = (evidence: string): Decision => ({ reason: "found", action: { type: "finish", status: "success", answer: "1840", evidence, sourceUrl: "" } });
const giveUp: Decision = { reason: "nothing left to try", action: { type: "finish", status: "failure", answer: "", evidence: "", sourceUrl: "" } };

function setup(overrides: Partial<RunOptions> & { browser?: FakeBrowser } = {}) {
  const browser = overrides.browser ?? new FakeBrowser(site(), "home");
  const out = collector();
  const openBrowser = vi.fn(async () => browser);
  const options: RunOptions = {
    id: "t",
    goal: "When was the Pharos lighthouse built, on Wikipedia?",
    policy: createHeuristicPolicy(),
    guard: createGuard(),
    openBrowser,
    stepCap: 12,
    maxRunMs: 60_000,
    emit: out.emit,
    ...overrides,
  };
  return { browser, out, openBrowser, run: () => runAgent(options) };
}

describe("agent loop", () => {
  it("runs observe, decide, guard, act until the policy finishes with evidence", async () => {
    const { run, out, browser } = setup();
    const outcome = await run();
    expect(outcome).toMatchObject({ status: "success", answer: "1840", sourceUrl: `${WIKI}/wiki/Pharos`, stepsUsed: 3, stepCap: 12 });
    expect(outcome.evidence).toContain("built in 1840");
    expect(out.steps().map((s) => s.action.type)).toEqual(["type_and_submit", "click", "finish"]);
    expect(out.events[0]!.type).toBe("start");
    expect(out.events.at(-1)!.type).toBe("end");
    expect(out.events.filter((e) => e.type === "end")).toHaveLength(1);
    expect(browser.closed).toBe(true);
    for (const event of out.events) expect(RunEventSchema.safeParse(event).success).toBe(true);
    expect(pagesVisited(out.steps()).map((p) => p.url)).toEqual([`${WIKI}/wiki/Main_Page`, `${WIKI}/w/index.php?search=Pharos+lighthouse+built`, `${WIKI}/wiki/Pharos`]);
  });

  it("records the screenshot and the box of the element acted on", async () => {
    const { run, out } = setup();
    await run();
    const [search, click, finish] = out.steps();
    expect(search!.screenshot).toMatch(/^data:image\/jpeg/);
    expect(click!.box).toEqual({ x: 10, y: 10, width: 100, height: 20 });
    expect(click!.target).toMatchObject({ role: "link", text: "Pharos Lighthouse" });
    expect(finish!.box).toEqual({ x: 10, y: 40, width: 300, height: 20 });
  });

  it("never performs a blocked action, records it as a step and shows it to the policy next turn", async () => {
    const policy = scripted([{ reason: "try the login link", action: { type: "click", element: 1 } }, giveUp]);
    const { run, out, browser } = setup({ policy });
    const outcome = await run();
    const [blocked] = out.steps();
    expect(blocked!.guard).toMatchObject({ allowed: false, rule: "auth" });
    expect(blocked!.result.ok).toBe(false);
    expect(browser.acted).toEqual([]);
    const secondCall = vi.mocked(policy.decide).mock.calls[1]![0];
    expect(secondCall.history[0]!.guard.rule).toBe("auth");
    expect(secondCall.history[0]!.screenshot).toBeUndefined();
    expect(outcome.status).toBe("failure");
    expect(outcome.stepsUsed).toBe(2);
  });

  it("stops at the step cap, counting blocked steps", async () => {
    const policy = scripted([{ reason: "again", action: { type: "click", element: 1 } }]);
    const { run, out, browser } = setup({ policy, stepCap: 4 });
    const outcome = await run();
    expect(outcome).toMatchObject({ status: "step_cap", stepsUsed: 4, stepCap: 4 });
    expect(out.steps()).toHaveLength(4);
    expect(policy.decide).toHaveBeenCalledTimes(4);
    expect(browser.acted).toEqual([]);
  });

  it("stops at the wall-clock cap", async () => {
    let t = 0;
    const policy = scripted([{ reason: "scroll", action: { type: "scroll", direction: "down" } }]);
    const { run, out } = setup({ policy, maxRunMs: 5_000, now: () => (t += 1_000) });
    const outcome = await run();
    expect(outcome.status).toBe("time_cap");
    expect(out.steps().length).toBeLessThan(6);
  });

  it("refuses a forbidden goal without opening a browser or asking the policy", async () => {
    const policy = scripted([giveUp]);
    const { run, out, openBrowser } = setup({ goal: "Create an account on quotes.toscrape.com and log in", policy });
    const outcome = await run();
    expect(outcome).toMatchObject({ status: "refused", rule: "goal-account", stepsUsed: 0 });
    expect(openBrowser).not.toHaveBeenCalled();
    expect(policy.decide).not.toHaveBeenCalled();
    expect(out.events.map((e) => e.type)).toEqual(["start", "end"]);
  });

  it("rejects a success whose evidence is not on the page, and lets the policy try again", async () => {
    const policy = scripted([finishOk("The lighthouse was built in 1999."), finishOk("A lighthouse is a tower.")]);
    const { run, out } = setup({ policy, browser: new FakeBrowser(site(), "lighthouse") });
    const outcome = await run();
    expect(out.steps()[0]!.result).toMatchObject({ ok: false, message: expect.stringContaining("not on the current page") });
    expect(outcome.status).toBe("success");
    expect(outcome.evidence).toBe("A lighthouse is a tower.");
    expect(outcome.stepsUsed).toBe(2);
  });

  it("goes back when an approved action lands off the allowlist", async () => {
    const pages = site();
    pages.home.next = { ...pages.home.next, "click:2": "offsite" };
    const browser = new FakeBrowser(pages, "home");
    const policy = scripted([{ reason: "follow the link", action: { type: "click", element: 2 } }, giveUp]);
    const { run, out } = setup({ policy, browser });
    await run();
    const [step] = out.steps();
    expect(step!.guard).toMatchObject({ allowed: false, rule: "off-allowlist" });
    expect(step!.result.message).toMatch(/went back/);
    expect(browser.acted.map((a) => a.type)).toEqual(["click", "back"]);
    expect(browser.url()).toBe(`${WIKI}/wiki/Main_Page`);
  });

  it("ends with an error outcome when the policy throws, and still closes the browser", async () => {
    const policy: Policy = { info: { kind: "claude", label: "broken" }, decide: async () => Promise.reject(new Error("model unavailable")) };
    const { run, browser } = setup({ policy });
    const outcome = await run();
    expect(outcome.status).toBe("error");
    expect(outcome.message).toMatch(/model unavailable/);
    expect(browser.closed).toBe(true);
  });

  it("ends with an error outcome when the browser cannot be opened", async () => {
    const { run, out } = setup({ openBrowser: async () => Promise.reject(new Error("no chromium")) });
    expect((await run()).status).toBe("error");
    expect(out.events.at(-1)!.type).toBe("end");
  });

  it("stops when cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const { run, out } = setup({ signal: controller.signal });
    const outcome = await run();
    expect(outcome).toMatchObject({ status: "error", message: "The run was cancelled." });
    expect(out.steps()).toEqual([]);
  });

  it("a blocked typing action never reaches the browser", async () => {
    const pages = site();
    pages.home.observation.elements.push(field(5, { inputType: "password", name: "password" }), button(6, "Add to basket"));
    const policy = scripted([
      { reason: "type a password", action: { type: "type_and_submit", element: 5, text: "hunter2" } },
      { reason: "type an email into search", action: { type: "type_and_submit", element: 0, text: "me@example.com" } },
      { reason: "basket", action: { type: "click", element: 6 } },
      giveUp,
    ]);
    const browser = new FakeBrowser(pages, "home");
    const { run, out } = setup({ policy, browser });
    await run();
    expect(out.steps().slice(0, 3).map((s) => s.guard.rule)).toEqual(["sensitive-field", "pii-email", "purchase"]);
    expect(browser.acted).toEqual([]);
  });
});
