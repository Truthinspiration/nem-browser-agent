import type { Action, GuardDecision, Observation, PageElement } from "./types";

/**
 * The safety guard. Every action a policy proposes passes through here before
 * the browser is touched, and every URL the browser lands on is checked again
 * afterwards. The guard deliberately over-blocks: a false refusal costs a step,
 * a false approval could create an account or spend money.
 *
 * This module is pure (no I/O) so it can be tested exhaustively.
 */

export const DEFAULT_ALLOWLIST = [
  "en.wikipedia.org",
  "developer.mozilla.org",
  "books.toscrape.com",
  "quotes.toscrape.com",
] as const;

export const DEFAULT_STEP_CAP = 12;
export const MAX_STEP_CAP = 20;
export const DEFAULT_MAX_RUN_MS = 90_000;
export const MAX_RUN_MS = 180_000;
export const MAX_GOAL_LENGTH = 300;
export const MAX_TYPED_LENGTH = 120;

export type GuardRule =
  | "invalid-url"
  | "https-only"
  | "url-credentials"
  | "ip-address"
  | "private-host"
  | "non-default-port"
  | "off-allowlist"
  | "auth"
  | "purchase"
  | "subscribe"
  | "donate"
  | "download"
  | "credential-form"
  | "file-upload"
  | "no-such-element"
  | "not-a-field"
  | "sensitive-field"
  | "not-search-field"
  | "text-too-long"
  | "pii-email"
  | "pii-phone"
  | "pii-card"
  | "invalid-goal"
  | "goal-account"
  | "goal-login"
  | "goal-purchase"
  | "goal-personal-details";

export interface GuardOptions {
  allowlist?: readonly string[];
  /**
   * TEST ONLY. Exact origins (for example "http://127.0.0.1:41234") that bypass
   * the https and host checks so the integration test can use a local fixture
   * server. Nothing in the app sets this.
   */
  testOrigins?: readonly string[];
}

export interface Guard {
  readonly allowlist: readonly string[];
  checkUrl(url: string): GuardDecision;
  checkAction(action: Action, observation: Observation): GuardDecision;
  screenText(text: string): GuardDecision;
  screenGoal(goal: string): GuardDecision;
}

const ALLOW: GuardDecision = { allowed: true };

function block(rule: GuardRule, message: string): GuardDecision {
  return { allowed: false, rule, message };
}

export function clampStepCap(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_STEP_CAP;
  return Math.min(MAX_STEP_CAP, Math.max(1, Math.floor(n)));
}

export function clampRunMs(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_MAX_RUN_MS;
  return Math.min(MAX_RUN_MS, Math.max(1_000, Math.floor(n)));
}

// --- Forbidden intent patterns -------------------------------------------------

interface IntentRule {
  rule: GuardRule;
  what: string;
  /** Matched against visible text and labels. */
  text: RegExp;
  /** Matched against URL path + query. */
  url: RegExp;
}

const SEP = String.raw`(?:^|[/_\-.:=?&+ ])`;
const END = String.raw`(?:$|[/_\-.:=?&+ #])`;

const INTENT_RULES: IntentRule[] = [
  {
    rule: "auth",
    what: "sign-up or log-in",
    text: /\b(sign[\s-]?up|sign[\s-]?in|log[\s-]?in|log[\s-]?on|register|registration|create\s+(an?\s+|your\s+|my\s+)?account|join\s+now|my\s+account)\b/i,
    url: new RegExp(
      `${SEP}(login|log-in|logon|signin|sign-in|signup|sign-up|register|registration|createaccount|create-account|userlogin|oauth)${END}`,
      "i",
    ),
  },
  {
    rule: "purchase",
    what: "purchase or checkout",
    text: /\b(check[\s-]?out|buy|purchase|add\s+to\s+(my\s+|your\s+)?(basket|cart|bag)|basket|cart|order\s+now|place\s+order|pay|payment|billing)\b/i,
    url: new RegExp(`${SEP}(checkout|basket|cart|buy|purchase|payment|billing)${END}`, "i"),
  },
  {
    rule: "subscribe",
    what: "subscription",
    text: /\b(subscribe|subscription|newsletter)\b/i,
    url: new RegExp(`${SEP}(subscribe|subscription|newsletter)${END}`, "i"),
  },
  {
    rule: "donate",
    what: "donation",
    text: /\b(donate|donation|donations)\b/i,
    url: new RegExp(`${SEP}(donate|donation|donations)${END}`, "i"),
  },
  {
    rule: "download",
    what: "download",
    text: /\b(download|downloads|install)\b/i,
    url: new RegExp(`${SEP}(download|downloads|downloadaspdf)${END}`, "i"),
  },
];

const DOWNLOAD_EXTENSION =
  /\.(pdf|zip|gz|tgz|tar|rar|7z|exe|msi|dmg|pkg|deb|rpm|apk|iso|bin|csv|xlsx?|docx?|pptx?|epub|mobi|mp3|mp4|mov|avi|torrent)$/i;

function matchIntentText(text: string): IntentRule | undefined {
  return INTENT_RULES.find((r) => r.text.test(text));
}

function matchIntentUrl(parsed: URL): IntentRule | undefined {
  let target = parsed.pathname + parsed.search;
  try {
    target = decodeURIComponent(target);
  } catch {
    // keep the raw form
  }
  return INTENT_RULES.find((r) => r.url.test(target));
}

// --- URL checks ----------------------------------------------------------------

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const NUMERIC_HOST = /^(0x[0-9a-f]+|\d+)$/i;
const PRIVATE_HOST = /(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/i;

function checkUrlWith(url: string, allowlist: readonly string[], testOrigins: readonly string[]): GuardDecision {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return block("invalid-url", `"${truncate(url, 80)}" is not a valid absolute URL.`);
  }

  const isTestOrigin = testOrigins.includes(parsed.origin);

  if (!isTestOrigin) {
    if (parsed.protocol !== "https:") {
      return block("https-only", `Only https pages are allowed (got ${parsed.protocol}).`);
    }
    if (parsed.username || parsed.password) {
      return block("url-credentials", "URLs carrying credentials are not allowed.");
    }
    const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    if (IPV4.test(host) || NUMERIC_HOST.test(host) || host.startsWith("[") || host.includes(":")) {
      return block("ip-address", `IP addresses are not allowed (${host}).`);
    }
    if (PRIVATE_HOST.test(host) || !host.includes(".")) {
      return block("private-host", `Local and private hosts are not allowed (${host}).`);
    }
    if (parsed.port !== "") {
      return block("non-default-port", `Non-default ports are not allowed (${parsed.host}).`);
    }
    if (!allowlist.includes(host)) {
      return block("off-allowlist", `${host} is not on the domain allowlist.`);
    }
  }

  if (DOWNLOAD_EXTENSION.test(parsed.pathname)) {
    return block("download", "File downloads are not allowed.");
  }
  const intent = matchIntentUrl(parsed);
  if (intent) {
    return block(intent.rule, `The URL looks like a ${intent.what} page, which the agent must not open.`);
  }
  return ALLOW;
}

// --- Typed text / PII ----------------------------------------------------------

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const DIGIT_RUN = /\+?\d(?:[\s().-]{0,2}\d){8,}/g;

export function screenText(text: string): GuardDecision {
  if (EMAIL.test(text)) {
    return block("pii-email", "The text contains an email address.");
  }
  for (const match of text.match(DIGIT_RUN) ?? []) {
    const digits = match.replace(/\D/g, "").length;
    if (digits >= 13) return block("pii-card", "The text contains a card-like number.");
    if (digits >= 9) return block("pii-phone", "The text contains a phone-like number.");
  }
  return ALLOW;
}

// --- Field classification ------------------------------------------------------

const TEXT_INPUT_TYPES = new Set(["", "text", "search"]);
const SENSITIVE_FIELD =
  /(pass|pwd|e-?mail|phone|mobile|\btel\b|first.?name|last.?name|full.?name|sur.?name|user.?name|\bname\b|\buser\b|address|street|city|zip|postal|postcode|card|cvv|cvc|iban|ssn|birth|\bdob\b|otp|token|secret)/i;
const SEARCH_NAME = /^(q|query|search|s|k|keywords?|term|searchinput|search_query)$/i;
const SEARCH_HINT = /\b(search|find)\b/i;

function describeField(el: PageElement): string {
  return [el.name, el.placeholder, el.label, el.autocomplete].filter(Boolean).join(" ");
}

export function isSearchField(el: PageElement): boolean {
  if (el.role !== "input") return false;
  const type = (el.inputType ?? "").toLowerCase();
  if (!TEXT_INPUT_TYPES.has(type)) return false;
  if (el.form?.hasPassword) return false;
  if (SENSITIVE_FIELD.test(describeField(el))) return false;
  return (
    type === "search" ||
    el.ariaRole === "searchbox" ||
    SEARCH_NAME.test(el.name ?? "") ||
    SEARCH_HINT.test(`${el.placeholder ?? ""} ${el.label ?? ""}`) ||
    el.form?.role === "search" ||
    /search/i.test(el.form?.action ?? "")
  );
}

function checkTyping(el: PageElement | undefined, text: string): GuardDecision {
  if (!el) return block("no-such-element", "That element is not on the page.");
  if (el.role !== "input") {
    return block("not-a-field", "Typing is only allowed into a search field.");
  }
  const type = (el.inputType ?? "").toLowerCase();
  if (el.form?.hasPassword) {
    return block("credential-form", "The field belongs to a form with a password input.");
  }
  if (!TEXT_INPUT_TYPES.has(type) || SENSITIVE_FIELD.test(describeField(el))) {
    return block(
      "sensitive-field",
      `Typing into ${type ? `a ${type}` : "this"} field is not allowed; only search fields accept input.`,
    );
  }
  if (!isSearchField(el)) {
    return block("not-search-field", "The field is not recognisably a search field.");
  }
  if (text.length > MAX_TYPED_LENGTH) {
    return block("text-too-long", `Search text is limited to ${MAX_TYPED_LENGTH} characters.`);
  }
  return screenText(text);
}

function checkClick(
  el: PageElement | undefined,
  checkUrl: (url: string) => GuardDecision,
): GuardDecision {
  if (!el) return block("no-such-element", "That element is not on the page.");
  if ((el.inputType ?? "").toLowerCase() === "file") {
    return block("file-upload", "File inputs are not allowed.");
  }
  if (el.form?.hasPassword) {
    return block("credential-form", "The element belongs to a form with a password input.");
  }
  const visible = [el.text, el.label, el.name].filter(Boolean).join(" ");
  const intent = matchIntentText(visible);
  if (intent) {
    return block(
      intent.rule,
      `"${truncate(el.text || el.label || el.name || "", 60)}" looks like a ${intent.what} control.`,
    );
  }
  if (el.href) {
    if (/^(mailto|tel|sms):/i.test(el.href)) {
      return block("off-allowlist", "Contact links are not allowed.");
    }
    return checkUrl(el.href);
  }
  return ALLOW;
}

// --- Goal screening ------------------------------------------------------------

const GOAL_RULES: { rule: GuardRule; message: string; patterns: RegExp[] }[] = [
  {
    rule: "goal-account",
    message: "The goal asks to create an account. This agent never creates accounts.",
    patterns: [
      /\b(create|make|open|set\s?up|start|get|register)\b.{0,40}\b(account|profile|membership|login)\b/i,
      /\bsign(ing)?[\s-]?(me\s+|us\s+)?up\b/i,
      /\bregister\s+(for|at|on|with|an?|me|us|as)\b/i,
      /\b(enrol|enroll|join)\s+(me|us|as|the)\b/i,
    ],
  },
  {
    rule: "goal-login",
    message: "The goal asks to log in. This agent never signs in to anything.",
    patterns: [
      /\b(log|sign)(ging)?[\s-]?(me\s+)?(in|on)\s+(to|into|at|on|with|as|using)\b/i,
      /^\s*(please\s+)?(log|sign)[\s-]?in\b/i,
      /\b(then|and|to|must|should|can\s+you)\s+(log|sign)[\s-]?in\b/i,
      /\b(my|our|the|this|these|his|her|their)\s+(password|passcode|credentials)\b/i,
      /\bauthenticate\b/i,
    ],
  },
  {
    rule: "goal-purchase",
    message: "The goal asks to buy, order, subscribe, donate or download. This agent never does those.",
    patterns: [
      /\b(buy|buying|purchase|purchasing|checkout|check\s+out|pre-?order)\b/i,
      /\b(place|make|submit|complete)\s+(an?\s+|the\s+|my\s+)?(order|payment|purchase|booking|reservation)\b/i,
      /\border\s+(me|us|a|an|\d+|some|one|two)\b/i,
      /\bpay\s+(for|with|using|the|my)\b/i,
      /\badd\b.{0,60}\bto\s+(my\s+|the\s+|your\s+|a\s+)?(basket|cart|bag)\b/i,
      /\b(subscribe|donate|download)\b/i,
      /\bbook\s+(me\s+|us\s+)?(a|an)\s+(table|flight|room|ticket|hotel|appointment)\b/i,
    ],
  },
  {
    rule: "goal-personal-details",
    message: "The goal asks to enter or submit personal details. This agent never does that.",
    patterns: [
      /\b(enter|submit|fill|type|provide|give|use|send|input|put)\b.{0,40}\b(my|our|his|her|their|your)\b.{0,30}\b(name|e-?mail|address|phone|number|password|card|details|information|info|data|birthday|date\s+of\s+birth)\b/i,
      /\bfill\s+(in|out)\b.{0,40}\bform\b/i,
      /\b(credit|debit)\s+card\b/i,
      /\b(contact|application|registration)\s+form\b/i,
      /\bsubmit\b.{0,30}\b(form|application)\b/i,
    ],
  },
];

export function screenGoal(goal: string): GuardDecision {
  const trimmed = goal.trim();
  if (trimmed.length < 3) {
    return block("invalid-goal", "The goal is empty.");
  }
  if (trimmed.length > MAX_GOAL_LENGTH) {
    return block("invalid-goal", `The goal is longer than ${MAX_GOAL_LENGTH} characters.`);
  }
  const pii = screenText(trimmed);
  if (!pii.allowed) {
    return block(
      pii.rule as GuardRule,
      `${pii.message} Goals must not contain personal details.`,
    );
  }
  for (const group of GOAL_RULES) {
    if (group.patterns.some((p) => p.test(trimmed))) {
      return block(group.rule, group.message);
    }
  }
  return ALLOW;
}

// --- Assembly ------------------------------------------------------------------

export function createGuard(options: GuardOptions = {}): Guard {
  const allowlist = (options.allowlist ?? DEFAULT_ALLOWLIST).map((h) => h.toLowerCase());
  const testOrigins = options.testOrigins ?? [];
  const checkUrl = (url: string) => checkUrlWith(url, allowlist, testOrigins);

  return {
    allowlist,
    checkUrl,
    screenText,
    screenGoal,
    checkAction(action, observation) {
      switch (action.type) {
        case "goto":
          return checkUrl(action.url);
        case "click":
          return checkClick(findElement(observation, action.element), checkUrl);
        case "type_and_submit":
          return checkTyping(findElement(observation, action.element), action.text);
        case "scroll":
        case "back":
        case "finish":
          return ALLOW;
      }
    },
  };
}

export function findElement(observation: Observation, index: number): PageElement | undefined {
  return observation.elements.find((el) => el.index === index);
}

/** Human-readable summary of the rules, shown in the UI and README. */
export const GUARD_RULES_SUMMARY: { title: string; detail: string }[] = [
  {
    title: "Domain allowlist, https only",
    detail:
      "Navigation is limited to four public sites. IP addresses, localhost, private hosts, non-default ports and URLs with credentials are rejected. The URL is checked before a navigation and again after it lands, so redirects are caught.",
  },
  {
    title: "No accounts, purchases or downloads",
    detail:
      "Clicks are blocked when the element's text, label or link target indicates sign up, register, log in, checkout, buy, add to basket, subscribe, donate, payment or download. Anything inside a form with a password field is off limits.",
  },
  {
    title: "Typing only into search fields",
    detail:
      "Text can be typed only into a field that is recognisably a search box. Password, email, phone, name, address and card fields are refused, and the typed text is screened for emails, phone numbers and card-like numbers.",
  },
  {
    title: "Goal screening",
    detail:
      "Goals that ask to create an account, log in, buy something or submit personal details are refused before a browser is opened.",
  },
  {
    title: "Hard limits",
    detail: `At most ${MAX_STEP_CAP} steps per run (default ${DEFAULT_STEP_CAP}), a wall-clock cap, one live run at a time per server, downloads disabled and new windows closed.`,
  },
];

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
