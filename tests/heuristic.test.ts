import { describe, expect, it } from "vitest";
import { answerKind, chooseSite, decideHeuristic, extractAnswer, goalTerms, scoreLinks, searchQuery, SITES } from "@/lib/agent/heuristic";
import type { PolicyInput } from "@/lib/agent/policy";
import { splitSentences } from "@/lib/agent/text";
import type { Observation, Step } from "@/lib/agent/types";
import { button, field, link, obs } from "./helpers";

const EIFFEL = "Find the year the Eiffel Tower was completed, on Wikipedia";
const FLAT = "What is the default depth of Array.prototype.flat according to MDN?";
const BOOK = 'Find the price of the book "In Her Wake" on books.toscrape.com';
const wiki = SITES[0]!;
const input = (goal: string, observation: Observation, history: Step[] = []): PolicyInput => ({ goal, observation, history, stepIndex: history.length + 1, stepCap: 12 });
const step = (partial: Partial<Step>): Step => ({
  index: 1,
  url: "https://en.wikipedia.org/wiki/Main_Page",
  title: "",
  reason: "",
  action: { type: "scroll", direction: "down" },
  guard: { allowed: true },
  result: { ok: true, message: "", url: "https://en.wikipedia.org/wiki/Main_Page" },
  viewport: { width: 1280, height: 800 },
  elapsedMs: 0,
  ...partial,
});

describe("reading the goal", () => {
  it("picks the site the goal names, defaulting to Wikipedia", () => {
    expect(chooseSite(EIFFEL).host).toBe("en.wikipedia.org");
    expect(chooseSite(FLAT).host).toBe("developer.mozilla.org");
    expect(chooseSite(BOOK).host).toBe("books.toscrape.com");
    expect(chooseSite("Find a quote by Einstein on quotes.toscrape.com").host).toBe("quotes.toscrape.com");
    expect(chooseSite("Who designed the Sydney Opera House?").host).toBe("en.wikipedia.org");
  });
  it("classifies what kind of answer is wanted", () => {
    expect([answerKind(EIFFEL), answerKind(BOOK), answerKind(FLAT), answerKind("How many moons does Mars have?"), answerKind("When was the bridge opened?")]).toEqual(["year", "price", "text", "number", "year"]);
  });
  it("drops site names and filler from the terms", () => {
    expect(goalTerms(EIFFEL, wiki)).toEqual(["eiffel", "tower", "complet"]);
    // "book" names the site and "in"/"her" are stopwords, so one distinctive term is left.
    expect(goalTerms(BOOK, SITES[2]!)).toEqual(["wake"]);
  });
  it("builds a search query from the goal's own words", () => {
    expect(searchQuery(EIFFEL, wiki)).toBe("Eiffel Tower completed");
    expect(searchQuery(FLAT, SITES[1]!)).toBe("default depth Array.prototype.flat");
  });
});

describe("extracting an answer", () => {
  const page = obs({
    url: "https://en.wikipedia.org/wiki/Eiffel_Tower",
    title: "Eiffel Tower - Wikipedia",
    heading: "Eiffel Tower",
    text: "The Eiffel Tower is a wrought-iron lattice tower in Paris.\nIt is named after the engineer Gustave Eiffel.\nThe main structural work was completed at the end of March 1889.[20] It was the tallest structure until 1930.",
  });
  it("returns the value and the sentence that supports it", () => {
    const found = extractAnswer(EIFFEL, page, wiki)!;
    expect(found.answer).toBe("1889");
    expect(found.evidence).toBe("The main structural work was completed at the end of March 1889.[20]");
    expect(page.text).toContain(found.evidence);
  });
  it("finds nothing when the page lacks the kind of value asked for", () => {
    expect(extractAnswer(EIFFEL, obs({ ...page, text: "The Eiffel Tower was completed after two years of work." }), wiki)).toBeNull();
  });
  it("finds nothing on an unrelated page, even one with years in it", () => {
    const other = obs({ url: "https://en.wikipedia.org/wiki/Paris", title: "Paris", heading: "Paris", text: "Paris hosted the Olympic Games in 1900 and 1924." });
    expect(extractAnswer(EIFFEL, other, wiki)).toBeNull();
  });
  it("does not answer from a search results page", () => {
    const results = obs({ ...page, url: "https://en.wikipedia.org/w/index.php?search=Eiffel+Tower+completed", heading: "Search results" });
    expect(extractAnswer(EIFFEL, results, wiki)).toBeNull();
  });
  it("uses the previous sentence as context", () => {
    const mdn = obs({
      url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/flat",
      title: "Array.prototype.flat() - JavaScript | MDN",
      heading: "Array.prototype.flat()",
      text: "Parameters\ndepth Optional\nThe depth level specifying how deep a nested array structure should be flattened. Defaults to 1.",
    });
    const found = extractAnswer(FLAT, mdn, SITES[1]!)!;
    expect(found.answer).toBe("Defaults to 1.");
    expect(found.evidence).toBe("The depth level specifying how deep a nested array structure should be flattened. Defaults to 1.");
  });
  it("reads a price from a product page whose heading is the product", () => {
    const product = obs({ url: "https://books.toscrape.com/catalogue/in-her-wake_980/index.html", title: "In Her Wake | Books to Scrape", heading: "In Her Wake", text: "In Her Wake\n£12.84\nIn stock (1 available)" });
    expect(extractAnswer(BOOK, product, SITES[2]!)).toMatchObject({ answer: "£12.84" });
    const listing = obs({ url: "https://books.toscrape.com/", title: "All products | Books to Scrape", heading: "All products", text: "A Light in the ...\n£51.77\nIn stock" });
    expect(extractAnswer(BOOK, listing, SITES[2]!)).toBeNull();
  });
  it("splits sentences after footnote markers", () => {
    expect(splitSentences("It opened in 1889.[20] Because the lifts were slow, people walked.").map((s) => s.text)).toEqual(["It opened in 1889.[20]", "Because the lifts were slow, people walked."]);
  });
});

describe("choosing an action", () => {
  it("starts at the site's home page", () => {
    expect(decideHeuristic(input(EIFFEL, obs({ url: "about:blank" }))).action).toEqual({ type: "goto", url: "https://en.wikipedia.org/wiki/Main_Page" });
  });
  it("searches when there is a search box and it has not searched yet", () => {
    const home = obs({ elements: [field(0, { inputType: "search", name: "search" }), link(1, "Tower Bridge", "https://en.wikipedia.org/wiki/Tower_Bridge")] });
    expect(decideHeuristic(input(EIFFEL, home)).action).toEqual({ type: "type_and_submit", element: 0, text: "Eiffel Tower completed" });
  });
  it("opens a search dialog when the box is behind a button", () => {
    const home = obs({ url: "https://developer.mozilla.org/en-US/", elements: [button(3, "Search", { label: "Search the site" })] });
    expect(decideHeuristic(input(FLAT, home)).action).toEqual({ type: "click", element: 3 });
  });
  it("never types into a field that is not a search box", () => {
    const home = obs({ elements: [field(0, { name: "email", inputType: "email" }), field(1, { name: "comment" })] });
    expect(decideHeuristic(input(EIFFEL, home)).action.type).not.toBe("type_and_submit");
  });
  it("ranks the link whose text is mostly goal terms first", () => {
    const results = obs({
      url: "https://en.wikipedia.org/w/index.php?search=x",
      elements: [
        link(0, "Eiffel Tower replicas and derivatives", "https://en.wikipedia.org/wiki/Eiffel_Tower_replicas"),
        link(1, "Eiffel Tower", "https://en.wikipedia.org/wiki/Eiffel_Tower"),
        link(2, "Gustave Eiffel", "https://en.wikipedia.org/wiki/Gustave_Eiffel"),
        link(3, "Privacy policy", "https://en.wikipedia.org/wiki/Privacy"),
      ],
    });
    const ranked = scoreLinks(goalTerms(EIFFEL, wiki), results, new Set());
    expect(ranked.map((r) => r.element.index)).toEqual([1, 0, 2]);
    const searched = [step({ action: { type: "type_and_submit", element: 0, text: "Eiffel Tower completed" } })];
    expect(decideHeuristic(input(EIFFEL, results, searched)).action).toEqual({ type: "click", element: 1 });
  });
  it("pages through a listing when nothing matches, then gives up honestly", () => {
    const listing = obs({ url: "https://books.toscrape.com/", heading: "All products", elements: [link(0, "Tipping the Velvet", "https://books.toscrape.com/catalogue/tipping-the-velvet_999/index.html"), link(1, "next", "https://books.toscrape.com/catalogue/page-2.html")] });
    expect(decideHeuristic(input(BOOK, listing)).action).toEqual({ type: "click", element: 1 });
    const paged = Array.from({ length: 5 }, (_, i) => step({ index: i + 1, action: { type: "click", element: 1 }, target: { role: "link", text: "next" } }));
    const scrolled = [...paged, step({ index: 6, action: { type: "scroll", direction: "down" } })];
    const decision = decideHeuristic(input(BOOK, listing, scrolled));
    expect(decision.action).toMatchObject({ type: "finish", status: "failure" });
    expect(decision.reason).toMatch(/Could not find it/);
  });
  it("does not retry a link the guard blocked, and says why it stopped", () => {
    const quotes = obs({ url: "https://quotes.toscrape.com/", heading: "Quotes to Scrape", elements: [link(0, "GoodReads.com", "https://www.goodreads.com/quotes"), link(1, "Login", "https://quotes.toscrape.com/login")] });
    const goal = "Open the GoodReads page that quotes.toscrape.com credits for its quotes";
    expect(decideHeuristic(input(goal, quotes)).action).toEqual({ type: "click", element: 0 });
    const blocked = step({ url: quotes.url, action: { type: "click", element: 0 }, target: { role: "link", text: "GoodReads.com", href: "https://www.goodreads.com/quotes" }, guard: { allowed: false, rule: "off-allowlist", message: "x" }, result: { ok: false, message: "Blocked", url: quotes.url } });
    const decision = decideHeuristic(input(goal, quotes, [blocked]));
    expect(decision.action).toMatchObject({ type: "finish", status: "failure" });
    expect(decision.reason).toMatch(/blocked by the safety guard \(off-allowlist\)/);
  });
  it("finishes with evidence copied from the page", () => {
    const page = obs({ url: "https://en.wikipedia.org/wiki/Eiffel_Tower", title: "Eiffel Tower", heading: "Eiffel Tower", text: "The tower was completed in 1889." });
    const decision = decideHeuristic(input(EIFFEL, page));
    expect(decision.action).toEqual({ type: "finish", status: "success", answer: "1889", evidence: "The tower was completed in 1889.", sourceUrl: page.url });
  });
  it("is deterministic", () => {
    const page = obs({ elements: [field(0, { inputType: "search", name: "search" })] });
    expect(decideHeuristic(input(EIFFEL, page))).toEqual(decideHeuristic(input(EIFFEL, page)));
  });
});
