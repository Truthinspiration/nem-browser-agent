import type { Browser, BrowserContext, Page } from "playwright";
import type { ActResult, AgentBrowser } from "./browser";
import type { Guard } from "./guard";
import type { Box, BrowserAction, Observation } from "./types";
import { ObservationSchema } from "./types";

export const VIEWPORT = { width: 1280, height: 800 };
const NAV_TIMEOUT_MS = 20_000;
const MAX_ELEMENTS = 400;
const MAX_REDIRECTS = 5;
const MAX_TEXT_CHARS = 30_000;

/**
 * Runs in the page. Kept as a string so no build tool rewrites it. Collects the
 * visible text and the interactive elements, and tags each element with
 * data-agent-index so a later action can find exactly the element observed.
 */
const OBSERVE_SCRIPT = `(() => {
  const MAX = ${MAX_ELEMENTS};
  const clean = (s) => (s || "").replace(/\\s+/g, " ").trim();
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const st = getComputedStyle(el);
    return st.visibility !== "hidden" && st.display !== "none" && st.opacity !== "0";
  };
  const untag = (root) => {
    for (const el of root.querySelectorAll("*")) {
      el.removeAttribute("data-agent-index");
      if (el.shadowRoot) untag(el.shadowRoot);
    }
  };
  untag(document);
  const main = document.querySelector("main, [role=main], article, #content, #mw-content-text") || document.body;
  const selector = "a[href], button, input, select, textarea, [role=button], [role=link], [role=searchbox]";
  // Like querySelectorAll, but also looks inside open shadow roots (web components).
  const deep = (root, out) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.matches(selector)) out.push(el);
      if (el.shadowRoot) deep(el.shadowRoot, out);
    }
    return out;
  };
  const inMain = deep(main, []);
  const seen = new Set(inMain);
  // Search fields usually live in the page header, so they go first; then main content; then the rest.
  const all = deep(document, []);
  const fields = all.filter((el) => el.tagName === "INPUT" && !seen.has(el));
  fields.forEach((el) => seen.add(el));
  const rest = all.filter((el) => !seen.has(el));
  const elements = [];
  for (const el of [...fields, ...inMain, ...rest]) {
    if (elements.length >= MAX) break;
    if (!visible(el)) continue;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (tag === "input" && type === "hidden") continue;
    const ariaRole = el.getAttribute("role") || undefined;
    const isField = tag === "textarea" || tag === "select" || (tag === "input" && !["submit", "button", "image", "reset"].includes(type));
    const role = isField ? "input" : tag === "a" || ariaRole === "link" ? "link" : tag === "button" || tag === "input" || ariaRole === "button" ? "button" : "other";
    const labelled = el.id ? document.querySelector('label[for="' + CSS.escape(el.id) + '"]') : null;
    const img = el.querySelector("img[alt]");
    const label = clean(el.getAttribute("aria-label") || el.getAttribute("title") || (labelled && labelled.textContent) || (img && img.getAttribute("alt")) || "");
    const form = el.closest("form");
    const index = elements.length;
    el.setAttribute("data-agent-index", String(index));
    elements.push({
      index,
      tag,
      role,
      text: clean(tag === "input" ? el.value && type !== "password" && !isField ? el.value : "" : el.innerText || el.textContent).slice(0, 160),
      label: label ? label.slice(0, 160) : undefined,
      href: tag === "a" ? el.href : undefined,
      inputType: tag === "input" ? type || "text" : tag === "textarea" ? "textarea" : tag === "select" ? "select" : undefined,
      name: el.getAttribute("name") || undefined,
      placeholder: el.getAttribute("placeholder") || undefined,
      autocomplete: el.getAttribute("autocomplete") || undefined,
      ariaRole,
      form: form ? { role: form.getAttribute("role") || undefined, action: form.getAttribute("action") || undefined, hasPassword: !!form.querySelector('input[type="password"]') } : undefined,
    });
  }
  const h1 = document.querySelector("h1");
  return {
    url: location.href,
    title: clean(document.title),
    heading: clean(h1 && (h1.innerText || h1.textContent)),
    text: (main.innerText || "").replace(/[ \\t]+/g, " ").replace(/\\n\\s*\\n+/g, "\\n").trim().slice(0, ${MAX_TEXT_CHARS}),
    elements,
  };
})()`;

/** Runs in the page: finds the first text node run containing the quote and returns its box. */
const LOCATE_TEXT_SCRIPT = `((quote) => {
  const norm = (s) => s.replace(/\\s+/g, " ").trim();
  const want = norm(quote);
  if (!want) return null;
  const probe = want.slice(0, 60);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  let best = null;
  let bestLength = Infinity;
  while (walker.nextNode()) {
    const el = walker.currentNode;
    if (!el.children || ["SCRIPT", "STYLE", "NOSCRIPT"].includes(el.tagName)) continue;
    const text = norm(el.innerText || "");
    if (!text.includes(probe)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    // The element with the least text that still contains the quote is the tightest box.
    if (!best || text.length < bestLength) {
      best = el;
      bestLength = text.length;
    }
  }
  if (!best) return null;
  best.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  const r = best.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
})`;

function clip(box: Box): Box | undefined {
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  const width = Math.min(VIEWPORT.width, box.x + box.width) - x;
  const height = Math.min(VIEWPORT.height, box.y + box.height) - y;
  return width > 1 && height > 1 ? { x, y, width, height } : undefined;
}

export interface LaunchOptions {
  guard: Guard;
  /** Path to a Chromium binary; defaults to the one Playwright installed. */
  executablePath?: string;
}

/**
 * The real browser: headless Chromium driven by Playwright, with the guard also
 * enforced at the network layer. Even if a click the guard approved turns out to
 * navigate somewhere else, the request is aborted before it leaves the machine.
 */
export async function launchPlaywrightBrowser(options: LaunchOptions): Promise<AgentBrowser> {
  const { chromium } = await import("playwright");
  const browser: Browser = await chromium.launch({ headless: true, executablePath: options.executablePath });
  let context: BrowserContext;
  let page: Page;
  try {
    context = await browser.newContext({ viewport: VIEWPORT, acceptDownloads: false, locale: "en-GB", serviceWorkers: "block" });
    context.setDefaultTimeout(8_000);
    context.setDefaultNavigationTimeout(NAV_TIMEOUT_MS);
    page = await context.newPage();
  } catch (error) {
    await browser.close().catch(() => undefined);
    throw error;
  }

  // No second windows: anything a page opens is closed immediately.
  context.on("page", (opened) => {
    if (opened !== page) void opened.close().catch(() => undefined);
  });
  page.on("dialog", (dialog) => void dialog.dismiss().catch(() => undefined));
  page.on("download", (download) => void download.cancel().catch(() => undefined));

  await context.route("**/*", async (route) => {
    const request = route.request();
    try {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        // Top-level navigations: allowlisted GETs only.
        if (request.method() !== "GET" || !options.guard.checkUrl(request.url()).allowed) return await route.abort("blockedbyclient");
        // Playwright does not show redirect hops to this handler. So fetch without following
        // redirects and walk the chain by hand, checking every hop, before the browser is
        // given a response that would send it there.
        const response = await route.fetch({ maxRedirects: 0 });
        let probe = response;
        let current = request.url();
        for (let hop = 0; ; hop++) {
          const location = probe.headers()["location"];
          if (probe.status() < 300 || probe.status() >= 400 || !location) break;
          const next = new URL(location, current).toString();
          if (hop >= MAX_REDIRECTS || !options.guard.checkUrl(next).allowed) return await route.abort("blockedbyclient");
          current = next;
          probe = await context.request.fetch(next, { maxRedirects: 0 });
        }
        return await route.fulfill({ response });
      }
      if (!["GET", "HEAD"].includes(request.method())) {
        // Sub-requests may load page assets but may not submit anything.
        return await route.abort("blockedbyclient");
      }
      await route.continue();
    } catch {
      // The page went away while the request was pending.
      await route.abort().catch(() => undefined);
    }
  });

  const settle = async () => {
    await page.waitForLoadState("domcontentloaded", { timeout: NAV_TIMEOUT_MS }).catch(() => undefined);
    await page.waitForLoadState("networkidle", { timeout: 2_500 }).catch(() => undefined);
  };
  const target = (index: number) => page.locator(`[data-agent-index="${index}"]`).first();
  const failure = (error: unknown): ActResult => {
    const message = error instanceof Error ? error.message.split("\n")[0]! : String(error);
    return { ok: false, message: /ERR_BLOCKED_BY_CLIENT|ERR_ABORTED/.test(message) ? "The navigation was stopped by the guard at the network layer." : `The action failed: ${message.slice(0, 200)}` };
  };

  return {
    url: () => page.url(),
    viewport: () => VIEWPORT,

    async observe(): Promise<Observation> {
      await settle();
      try {
        return ObservationSchema.parse(await page.evaluate(OBSERVE_SCRIPT));
      } catch {
        // A navigation raced the script; wait and try once more.
        await settle();
        return ObservationSchema.parse(await page.evaluate(OBSERVE_SCRIPT));
      }
    },

    async act(action: BrowserAction): Promise<ActResult> {
      const before = page.url();
      try {
        switch (action.type) {
          case "goto":
            await page.goto(action.url, { waitUntil: "domcontentloaded" });
            break;
          case "click":
            await target(action.element).click({ timeout: 6_000 });
            break;
          case "type_and_submit":
            await target(action.element).fill(action.text, { timeout: 6_000 });
            await target(action.element).press("Enter");
            break;
          case "scroll":
            await page.mouse.wheel(0, action.direction === "down" ? 640 : -640);
            await page.waitForTimeout(250);
            return { ok: true, message: `Scrolled ${action.direction}.` };
          case "back":
            await page.goBack({ waitUntil: "domcontentloaded" });
            break;
        }
        await page.waitForTimeout(150);
        await settle();
        const after = page.url();
        return { ok: true, message: after === before ? "Done; the page address did not change." : `Now at ${after}` };
      } catch (error) {
        await settle();
        return failure(error);
      }
    },

    async locate(index: number): Promise<Box | undefined> {
      try {
        const el = target(index);
        await el.scrollIntoViewIfNeeded({ timeout: 2_000 });
        const box = await el.boundingBox({ timeout: 2_000 });
        return box ? clip(box) : undefined;
      } catch {
        return undefined;
      }
    },

    async locateText(quote: string): Promise<Box | undefined> {
      try {
        const box = (await page.evaluate(`${LOCATE_TEXT_SCRIPT}(${JSON.stringify(quote)})`)) as Box | null;
        return box ? clip(box) : undefined;
      } catch {
        return undefined;
      }
    },

    async screenshot(): Promise<string | undefined> {
      try {
        const buffer = await page.screenshot({ type: "jpeg", quality: 55, timeout: 8_000, animations: "disabled", caret: "hide" });
        return `data:image/jpeg;base64,${buffer.toString("base64")}`;
      } catch {
        return undefined;
      }
    },

    async close() {
      await context.close().catch(() => undefined);
      await browser.close().catch(() => undefined);
    },
  };
}
