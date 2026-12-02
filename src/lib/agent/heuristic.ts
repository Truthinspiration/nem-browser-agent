import { isSearchField } from "./guard";
import type { Policy, PolicyInput } from "./policy";
import { contentTokens, normaliseWhitespace, rawTokens, splitSentences, stem, stripHash } from "./text";
import type { Decision, Observation, PageElement, Step } from "./types";

/**
 * A deterministic policy for "find a fact on a site" goals. No model is involved:
 * it picks a start site, uses the site search or follows the links whose text best
 * overlaps the goal, and finishes only when it can quote a sentence that covers
 * the goal's terms. When it cannot, it says so instead of guessing.
 */

interface Site {
  host: string;
  start: string;
  /** Words in a goal that name this site. They select it and are dropped from the query. */
  names: string[];
  /** Words that hint at the site without naming it; kept in the query. */
  hints: string[];
}

export const SITES: Site[] = [
  { host: "en.wikipedia.org", start: "https://en.wikipedia.org/wiki/Main_Page", names: ["wikipedia", "wiki"], hints: [] },
  { host: "developer.mozilla.org", start: "https://developer.mozilla.org/en-US/", names: ["mdn", "mozilla"], hints: ["javascript", "css", "html", "prototype"] },
  { host: "books.toscrape.com", start: "https://books.toscrape.com/", names: ["books", "toscrape"], hints: ["book"] },
  { host: "quotes.toscrape.com", start: "https://quotes.toscrape.com/", names: ["quotes", "toscrape"], hints: ["quote"] },
];

const NOISE = new Set(["com", "org", "www", "http", "https", "en", "us", "html", "docs", "web", "open", "visit", "go", "navigate", "browse", "link", "linked", "called", "named"]);
const MAX_PAGINATION = 5;

export function chooseSite(goal: string): Site {
  const lower = goal.toLowerCase();
  const explicit = SITES.find((s) => lower.includes(s.host));
  if (explicit) return explicit;
  const words = new Set(rawTokens(goal));
  return (
    SITES.find((s) => s.names.some((n) => words.has(n)) && !(s.names.includes("toscrape") && !words.has(s.names[0]!))) ??
    SITES.find((s) => s.hints.some((h) => words.has(h))) ??
    SITES[0]!
  );
}

export type AnswerKind = "year" | "price" | "number" | "text";

export function answerKind(goal: string): AnswerKind {
  const g = goal.toLowerCase();
  if (/\b(what year|which year|the year|when (was|did|were))\b/.test(g)) return "year";
  if (/\b(price|cost|costs|how much)\b/.test(g)) return "price";
  if (/\b(how many|number of|count of)\b/.test(g)) return "number";
  return "text";
}

const YEAR = /\b(1[0-9]{3}|20[0-9]{2})\b/;
const PRICE = /[£$€]\s?\d[\d,]*(?:\.\d{2})?/;
const NUMBER = /\b\d[\d,.]*\b/;
const PATTERN: Record<AnswerKind, RegExp | null> = { year: YEAR, price: PRICE, number: NUMBER, text: null };

/** The goal's content terms, without the words that only name the site or the kind of answer. */
export function goalTerms(goal: string, site: Site): string[] {
  const drop = new Set([...site.names, ...site.host.split("."), ...NOISE, "price", "cost", "much"].map(stem));
  return [...new Set(contentTokens(goal).filter((t) => !drop.has(t)))];
}

/** The words to type into a site search: the goal's content words in their original form. */
export function searchQuery(goal: string, site: Site): string {
  const keep = new Set(goalTerms(goal, site));
  const words: string[] = [];
  for (const raw of normaliseWhitespace(goal.replace(/[^\p{L}\p{N}.\s-]/gu, " ")).split(" ")) {
    const bare = raw.replace(/^[.-]+|[.-]+$/g, "");
    const tokens = contentTokens(bare);
    if (bare && tokens.length && tokens.every((t) => keep.has(t)) && !words.includes(bare)) words.push(bare);
  }
  return words.join(" ").slice(0, 100);
}

const coverage = (terms: string[], text: string): number => {
  if (!terms.length) return 0;
  const have = new Set(contentTokens(text));
  return terms.filter((t) => have.has(t)).length / terms.length;
};

export interface Extraction {
  answer: string;
  evidence: string;
  score: number;
}

const isSearchPage = (o: Observation) => /[/?&=](search|q)\b|special:search/i.test(o.url) || /^search( results)?\b/i.test(o.heading);

/**
 * Looks for a sentence on the page that answers the goal. The sentence, together
 * with the sentence before it and the page heading, must cover at least three
 * quarters of the goal's terms, and must contain the kind of value asked for.
 */
export function extractAnswer(goal: string, observation: Observation, site: Site): Extraction | null {
  if (isSearchPage(observation)) return null;
  const terms = goalTerms(goal, site);
  if (!terms.length) return null;
  const kind = answerKind(goal);
  const pattern = PATTERN[kind];
  const context = `${observation.heading} ${observation.title}`;
  const pageCover = coverage(terms, context);
  let best: Extraction | null = null;

  for (const sentence of splitSentences(observation.text)) {
    if (sentence.text.length > 600) continue;
    const match = pattern ? pattern.exec(sentence.text) : null;
    if (pattern && !match) continue;
    const own = coverage(terms, sentence.text);
    const withPrevious = sentence.previous && sentence.previous.length < 400 ? coverage(terms, `${sentence.previous} ${sentence.text}`) : own;
    const total = coverage(terms, `${context} ${sentence.previous ?? ""} ${sentence.text}`);
    if (total < 0.75) continue;
    // The sentence itself has to carry part of the goal, unless the whole page is about the thing asked for.
    if (own === 0 && withPrevious === 0 && !(pattern && pageCover >= 0.75)) continue;
    if (kind === "text" && own === 0) continue;
    const score = total * 2 + own + withPrevious * 0.5 + pageCover * 0.5 - sentence.text.length / 4000;
    if (!best || score > best.score) {
      const usePrevious = withPrevious > own && sentence.previous;
      best = {
        answer: match ? match[0] : sentence.text,
        evidence: usePrevious ? `${sentence.previous} ${sentence.text}` : sentence.text,
        score,
      };
    }
  }
  return best;
}

export interface ScoredLink {
  element: PageElement;
  score: number;
}

const linkTokens = (el: PageElement) => [...new Set(contentTokens(`${el.text} ${el.label ?? ""}`).filter((t) => !NOISE.has(t)))];

/** Links ranked by how much of their own text is goal terms, weighted by how many terms they hit. */
export function scoreLinks(terms: string[], observation: Observation, exclude: Set<string>): ScoredLink[] {
  const want = new Set(terms);
  const here = stripHash(observation.url);
  const scored: ScoredLink[] = [];
  const seen = new Set<string>();
  for (const element of observation.elements) {
    if (element.role !== "link" || !element.href) continue;
    const href = stripHash(element.href);
    if (href === here || exclude.has(href) || seen.has(href)) continue;
    const tokens = linkTokens(element);
    if (!tokens.length || tokens.length > 12) continue;
    const overlap = tokens.filter((t) => want.has(t)).length;
    if (!overlap) continue;
    seen.add(href);
    scored.push({ element, score: (overlap * overlap) / tokens.length + overlap / (terms.length * 4) });
  }
  return scored.sort((a, b) => b.score - a.score || a.element.index - b.element.index);
}

const isNext = (el: PageElement) => el.role === "link" && /^(next|next page|more|older)\b/i.test(`${el.text} ${el.label ?? ""}`.trim().replace(/^[→›»\s]+/, ""));

function facts(history: Step[]) {
  const visited = new Set<string>();
  const refused = new Set<string>();
  let searched = false;
  let openedSearch = false;
  let paged = 0;
  let scrolled = 0;
  for (const step of history) {
    if (step.url) visited.add(stripHash(step.url));
    if (step.result.url) visited.add(stripHash(step.result.url));
    if (step.action.type === "type_and_submit" && step.guard.allowed) searched = true;
    if (step.action.type === "scroll") scrolled++;
    if (step.action.type === "click") {
      if (step.target?.role === "button" && /^search\b/i.test(step.target.text)) openedSearch = true;
      if (step.target?.href && (!step.guard.allowed || !step.result.ok)) refused.add(stripHash(step.target.href));
      if (step.result.ok && /^(next|more|older)\b/i.test(step.target?.text ?? "")) paged++;
    }
  }
  return { visited, refused, searched, openedSearch, paged, scrolled };
}

const fail = (reason: string): Decision => ({ action: { type: "finish", status: "failure", answer: "", evidence: "", sourceUrl: "" }, reason });

export function decideHeuristic(input: PolicyInput): Decision {
  const { goal, observation, history } = input;
  const site = chooseSite(goal);
  const terms = goalTerms(goal, site);
  const state = facts(history);

  if (observation.url === "about:blank" || !observation.url.startsWith("http")) {
    if (history.some((s) => s.action.type === "goto")) return fail(`Could not open ${site.host}.`);
    return { action: { type: "goto", url: site.start }, reason: `The goal points to ${site.host}, so start at its home page.` };
  }

  const found = extractAnswer(goal, observation, site);
  if (found) {
    return {
      action: { type: "finish", status: "success", answer: found.answer, evidence: found.evidence, sourceUrl: observation.url },
      reason: "This page has a sentence that covers the goal's terms and contains the kind of value asked for.",
    };
  }

  const search = observation.elements.find(isSearchField);
  const query = searchQuery(goal, site);
  if (search && !state.searched && query) {
    return { action: { type: "type_and_submit", element: search.index, text: query }, reason: `The site has a search box. Searching for the goal's key terms: "${query}".` };
  }

  // Some sites keep the search box behind a "Search" button that opens it.
  const opener = observation.elements.find((el) => el.role === "button" && /^search\b/i.test(el.text || el.label || ""));
  if (!search && opener && !state.searched && !state.openedSearch && query) {
    return { action: { type: "click", element: opener.index }, reason: "No search box is showing, but there is a Search button. Opening it." };
  }

  const exclude = new Set([...state.visited, ...state.refused]);
  const links = scoreLinks(terms, observation, exclude);
  const best = links[0];
  if (best && best.score >= 1) {
    return {
      action: { type: "click", element: best.element.index },
      reason: `"${(best.element.text || best.element.label || "").slice(0, 80)}" is the link that best matches the goal's terms.`,
    };
  }

  const lastBlocked = [...history].reverse().find((s) => !s.guard.allowed);
  if (lastBlocked && stripHash(lastBlocked.url) === stripHash(observation.url)) {
    return fail(`The only link matching the goal was blocked by the safety guard (${lastBlocked.guard.rule}), and nothing else on the page leads to it.`);
  }

  const next = observation.elements.find((el) => isNext(el) && el.href && !exclude.has(stripHash(el.href)));
  if (next && state.paged < MAX_PAGINATION) {
    return { action: { type: "click", element: next.index }, reason: "Nothing on this page matches the goal. Trying the next page of the listing." };
  }

  if (best && best.score >= 0.5 && history.length < input.stepCap - 2) {
    return { action: { type: "click", element: best.element.index }, reason: `No strong match. "${(best.element.text || best.element.label || "").slice(0, 80)}" is the closest link.` };
  }
  if (state.scrolled < 1 && !isSearchPage(observation)) {
    return { action: { type: "scroll", direction: "down" }, reason: "No matching text or link in view. Scrolling once to load more of the page." };
  }
  return fail(`Could not find it: after ${history.length} steps no page had text covering the goal's terms, and no remaining link matches them.`);
}

export function createHeuristicPolicy(): Policy {
  return {
    info: { kind: "heuristic", label: "Heuristic policy (no model)" },
    decide: async (input) => decideHeuristic(input),
  };
}
