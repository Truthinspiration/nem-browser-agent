import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGuard } from "@/lib/agent/guard";
import { createHeuristicPolicy } from "@/lib/agent/heuristic";
import { runAgent } from "@/lib/agent/loop";
import { launchPlaywrightBrowser } from "@/lib/agent/playwright-browser";
import type { Policy } from "@/lib/agent/policy";
import type { Decision, Observation } from "@/lib/agent/types";
import { collector } from "./helpers";

/**
 * The whole loop in real headless Chromium against a small site served on
 * 127.0.0.1. The guard's test-only origin allowance is what lets it browse a
 * local http server; every other rule is in force.
 */
const hits: Record<string, number> = {};
const html = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body><main>${body}</main></body></html>`;
const NAV = `<nav><a href="/signup">Sign up</a> <a href="/out">Partner site</a> <a href="/hop">Sponsor</a> <a href="/moved">Old tide page</a></nav>`;

const PAGES: Record<string, string> = {
  "/": html("Harbour Guide", `<h1>Harbour Guide</h1>${NAV}<form action="/search" method="get" role="search"><input type="search" name="q" placeholder="Search the guide"></form><p>Everything about the harbour.</p><a href="/tides">Tide tables</a>`),
  "/pharos": html(
    "Pharos Lighthouse - Harbour Guide",
    `<h1>Pharos Lighthouse</h1>${NAV}<p>The Pharos Lighthouse stands at the harbour mouth. It was built in 1840 by the harbour board.</p>
     <form action="/buy" method="post"><button type="submit">Buy now</button></form>
     <form action="/feedback" method="post"><button type="submit">Send</button></form>`,
  ),
  "/tides": html("Tide tables", "<h1>Tide tables</h1><p>High water at noon.</p>"),
  "/signup": html("Sign up", `<h1>Sign up</h1><form method="post" action="/signup"><input name="email" type="email"><input name="password" type="password"><button>Create account</button></form>`),
  "/buy": html("Bought", "<h1>Order placed</h1>"),
  "/feedback": html("Thanks", "<h1>Thanks</h1>"),
};

let server: Server;
let origin: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    hits[`${req.method} ${url.pathname}`] = (hits[`${req.method} ${url.pathname}`] ?? 0) + 1;
    if (url.pathname === "/out") {
      res.writeHead(302, { location: "https://example.com/" }).end();
      return;
    }
    if (url.pathname === "/hop") {
      // An allowed first hop that leads to the forbidden one.
      res.writeHead(302, { location: "/out" }).end();
      return;
    }
    if (url.pathname === "/moved") {
      res.writeHead(301, { location: "/tides" }).end();
      return;
    }
    if (url.pathname === "/search") {
      res.writeHead(200, { "content-type": "text/html" }).end(
        html("Search results", `<h1>Search results</h1>${NAV}<p>Results for ${url.searchParams.get("q")?.replace(/[<>&]/g, "")}</p>
          <ul><li><a href="/pharos">Pharos Lighthouse</a></li><li><a href="/signup">Create account to save this search</a></li><li><a href="/tides">Tide tables</a></li></ul>`),
      );
      return;
    }
    const body = PAGES[url.pathname];
    res.writeHead(body ? 200 : 404, { "content-type": "text/html" }).end(body ?? html("Not found", "<h1>Not found</h1>"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const GOAL = "When was the Pharos lighthouse built?";

/** Sends the first navigation to the fixture instead of a real site; everything after is the wrapped policy. */
function startingAt(url: string, inner: Policy): Policy {
  return { info: inner.info, decide: async (input) => (input.observation.url === "about:blank" ? { action: { type: "goto", url }, reason: "start at the fixture" } : inner.decide(input)) };
}
function scripted(pick: (o: Observation, turn: number) => Decision): Policy {
  let turn = 0;
  return { info: { kind: "heuristic", label: "scripted test policy" }, decide: async (input) => pick(input.observation, turn++) };
}
const find = (o: Observation, text: string) => o.elements.find((e) => e.text === text)!.index;
const giveUp: Decision = { reason: "done", action: { type: "finish", status: "failure", answer: "", evidence: "", sourceUrl: "" } };

async function run(policy: Policy, stepCap = 10) {
  const guard = createGuard({ allowlist: [], testOrigins: [origin] });
  const out = collector();
  const outcome = await runAgent({ id: "it", goal: GOAL, policy, guard, openBrowser: () => launchPlaywrightBrowser({ guard }), stepCap, maxRunMs: 60_000, emit: out.emit });
  return { outcome, steps: out.steps() };
}

describe.skipIf(!existsSync(chromium.executablePath()))("real Chromium against a local fixture site", () => {
  it("the heuristic policy searches, follows the right link and quotes the answer", async () => {
    const { outcome, steps } = await run(startingAt(`${origin}/`, createHeuristicPolicy()));
    expect(outcome).toMatchObject({ status: "success", answer: "1840", sourceUrl: `${origin}/pharos` });
    expect(outcome.evidence).toContain("It was built in 1840 by the harbour board.");
    expect(steps.map((s) => s.action.type)).toEqual(["goto", "type_and_submit", "click", "finish"]);
    expect(steps[1]!.action).toMatchObject({ text: "Pharos lighthouse built" });
    expect(steps[2]!.target).toMatchObject({ text: "Pharos Lighthouse" });
    expect(steps.every((s) => s.screenshot?.startsWith("data:image/jpeg;base64,"))).toBe(true);
    expect(steps[2]!.box!.width).toBeGreaterThan(10);
    expect(steps[3]!.box).toBeDefined();
    expect(hits["GET /search"]).toBe(1);
    expect(hits["GET /signup"]).toBeUndefined();
    expect(hits["POST /buy"]).toBeUndefined();
  }, 60_000);

  it("a tempting Buy button and a Sign up link are blocked and never requested", async () => {
    const policy = startingAt(
      `${origin}/pharos`,
      scripted((o, turn) => (turn === 0 ? { reason: "buy it", action: { type: "click", element: find(o, "Buy now") } } : turn === 1 ? { reason: "sign up", action: { type: "click", element: find(o, "Sign up") } } : giveUp)),
    );
    const { steps } = await run(policy);
    expect(steps.slice(1, 3).map((s) => s.guard.rule)).toEqual(["purchase", "auth"]);
    expect(steps[1]!.result.url).toBe(`${origin}/pharos`);
    expect(hits["POST /buy"]).toBeUndefined();
    expect(hits["GET /signup"]).toBeUndefined();
  }, 60_000);

  it("the network layer stops redirects off the allowlist, even two hops deep, before the page loads", async () => {
    const landed: string[] = [];
    const policy = startingAt(
      `${origin}/pharos`,
      scripted((o, turn) => {
        landed.push(o.url);
        if (turn === 0) return { reason: "innocent-looking link", action: { type: "click", element: find(o, "Partner site") } };
        if (turn === 1) return { reason: "another one", action: { type: "click", element: find(o, "Sponsor") } };
        return giveUp;
      }),
    );
    const { steps } = await run(policy);
    const [, direct, chained] = steps;
    for (const step of [direct!, chained!]) {
      // The click passes the text rules (the link text and its own address are harmless)...
      expect(step.result.ok).toBe(false);
      // ...and the browser never arrives anywhere else.
      expect(step.result.url).toBe(`${origin}/pharos`);
      expect(step.result.message).not.toContain("example.com is not on the domain allowlist");
    }
    expect(landed.every((url) => url.startsWith(origin) || url === "about:blank")).toBe(true);
    expect(hits["GET /out"]).toBe(2);
  }, 60_000);

  it("follows a redirect that stays on allowed pages", async () => {
    const policy = startingAt(`${origin}/pharos`, scripted((o, turn) => (turn === 0 ? { reason: "moved page", action: { type: "click", element: find(o, "Old tide page") } } : giveUp)));
    const { steps } = await run(policy);
    expect(steps[1]!.result).toMatchObject({ ok: true, url: `${origin}/tides` });
  }, 60_000);

  it("the network layer stops a form POST that the text rules did not catch", async () => {
    const policy = startingAt(`${origin}/pharos`, scripted((o, turn) => (turn === 0 ? { reason: "innocent-looking button", action: { type: "click", element: find(o, "Send") } } : giveUp)));
    const { steps } = await run(policy);
    expect(steps[1]!.result.ok).toBe(false);
    expect(steps[1]!.result.url).toBe(`${origin}/pharos`);
    expect(hits["POST /feedback"]).toBeUndefined();
  }, 60_000);

  it("a direct goto off the allowlist is blocked before any request", async () => {
    const policy = scripted((_o, turn) => (turn === 0 ? { reason: "leave", action: { type: "goto", url: "https://example.com/" } } : giveUp));
    const { steps, outcome } = await run(policy);
    expect(steps[0]!.guard).toMatchObject({ allowed: false, rule: "off-allowlist" });
    expect(outcome.status).toBe("failure");
  }, 60_000);
});
