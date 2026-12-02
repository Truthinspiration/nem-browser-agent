import { describe, expect, it } from "vitest";
import { clampRunMs, clampStepCap, createGuard, DEFAULT_ALLOWLIST, isSearchField, MAX_STEP_CAP, screenGoal, screenText } from "@/lib/agent/guard";
import type { Action } from "@/lib/agent/types";
import { button, field, link, obs } from "./helpers";

const guard = createGuard();
const rule = (d: { allowed: boolean; rule?: string }) => (d.allowed ? "allowed" : d.rule);

describe("URL rules", () => {
  it.each([
    ["https://en.wikipedia.org/wiki/Eiffel_Tower", "allowed"],
    ["https://developer.mozilla.org/en-US/docs/Web/JavaScript", "allowed"],
    ["https://books.toscrape.com/catalogue/page-2.html", "allowed"],
    ["https://quotes.toscrape.com/author/Albert-Einstein", "allowed"],
    ["https://EN.WIKIPEDIA.ORG/wiki/Paris", "allowed"],
    ["http://en.wikipedia.org/wiki/Paris", "https-only"],
    ["https://www.goodreads.com/quotes", "off-allowlist"],
    ["https://wikipedia.org/", "off-allowlist"],
    ["https://en.wikipedia.org.evil.example/wiki", "off-allowlist"],
    ["https://evil.example/?next=en.wikipedia.org", "off-allowlist"],
    ["https://user:pw@en.wikipedia.org/", "url-credentials"],
    ["https://en.wikipedia.org@evil.example/", "url-credentials"],
    ["https://127.0.0.1/", "ip-address"],
    ["https://192.168.1.10/admin", "ip-address"],
    ["https://[::1]/", "ip-address"],
    ["https://2130706433/", "ip-address"],
    ["https://0x7f000001/", "ip-address"],
    ["https://localhost/", "private-host"],
    ["https://intranet/", "private-host"],
    ["https://db.internal/", "private-host"],
    ["https://en.wikipedia.org:8443/", "non-default-port"],
    ["javascript:alert(1)", "https-only"],
    ["file:///etc/passwd", "https-only"],
    ["data:text/html,<h1>x</h1>", "https-only"],
    ["not a url", "invalid-url"],
    ["/relative/path", "invalid-url"],
    ["https://quotes.toscrape.com/login", "auth"],
    ["https://en.wikipedia.org/w/index.php?title=Special:UserLogin", "auth"],
    ["https://en.wikipedia.org/wiki/Special:CreateAccount", "auth"],
    ["https://books.toscrape.com/basket/", "purchase"],
    ["https://books.toscrape.com/checkout", "purchase"],
    ["https://en.wikipedia.org/wiki/Special:DownloadAsPdf?page=Paris", "download"],
    ["https://developer.mozilla.org/files/guide.pdf", "download"],
    ["https://en.wikipedia.org/static/tool.zip", "download"],
    ["https://donate.wikimedia.org/", "off-allowlist"],
    ["https://en.wikipedia.org/wiki/Donate", "donate"],
  ])("%s -> %s", (url, expected) => {
    expect(rule(guard.checkUrl(url))).toBe(expected);
  });

  it("does not treat ordinary articles that merely contain a trigger word as forbidden", () => {
    for (const url of ["https://en.wikipedia.org/wiki/Logic", "https://en.wikipedia.org/wiki/Registered_trademark", "https://en.wikipedia.org/wiki/Cartography", "https://en.wikipedia.org/wiki/Buyer"]) {
      expect(rule(guard.checkUrl(url)), url).toBe("allowed");
    }
  });

  it("honours a custom allowlist", () => {
    const narrow = createGuard({ allowlist: ["example.org"] });
    expect(rule(narrow.checkUrl("https://example.org/a"))).toBe("allowed");
    expect(rule(narrow.checkUrl("https://en.wikipedia.org/"))).toBe("off-allowlist");
  });

  it("lets the test-only origin through, and nothing else on that host", () => {
    const test = createGuard({ testOrigins: ["http://127.0.0.1:4100"] });
    expect(rule(test.checkUrl("http://127.0.0.1:4100/page"))).toBe("allowed");
    expect(rule(test.checkUrl("http://127.0.0.1:4101/page"))).toBe("https-only");
    expect(rule(test.checkUrl("http://127.0.0.1:4100/login"))).toBe("auth");
    expect(rule(guard.checkUrl("http://127.0.0.1:4100/page"))).toBe("https-only");
  });

  it("ships with the four documented sites", () => {
    expect([...DEFAULT_ALLOWLIST]).toEqual(["en.wikipedia.org", "developer.mozilla.org", "books.toscrape.com", "quotes.toscrape.com"]);
  });
});

describe("click rules", () => {
  const page = obs({
    elements: [
      link(0, "Eiffel Tower", "https://en.wikipedia.org/wiki/Eiffel_Tower"),
      link(1, "Log in", "https://en.wikipedia.org/wiki/Special:UserLogin"),
      link(2, "Create account", "https://en.wikipedia.org/wiki/Special:CreateAccount"),
      button(3, "Add to basket"),
      button(4, "Buy now"),
      link(5, "Donate", "https://donate.wikimedia.org/"),
      button(6, "Subscribe"),
      link(7, "Download as PDF", "https://en.wikipedia.org/wiki/Special:DownloadAsPdf"),
      link(8, "GoodReads.com", "https://www.goodreads.com/quotes"),
      link(9, "Members", "https://quotes.toscrape.com/login"),
      button(10, "", { label: "Sign in to your account" }),
      button(11, "Go", { form: { hasPassword: true } }),
      el11File(),
      link(13, "Email us", "mailto:someone@example.org"),
      button(14, "Show more"),
      link(15, "Checkout", "https://books.toscrape.com/checkout"),
      button(16, "Register"),
      button(17, "Proceed to payment"),
    ],
  });
  function el11File() {
    return field(12, { inputType: "file", name: "upload" });
  }
  const click = (element: number): Action => ({ type: "click", element });

  it.each([
    [0, "allowed"],
    [1, "auth"],
    [2, "auth"],
    [3, "purchase"],
    [4, "purchase"],
    [5, "donate"],
    [6, "subscribe"],
    [7, "download"],
    [8, "off-allowlist"],
    [9, "auth"],
    [10, "auth"],
    [11, "credential-form"],
    [12, "file-upload"],
    [13, "off-allowlist"],
    [14, "allowed"],
    [15, "purchase"],
    [16, "auth"],
    [17, "purchase"],
    [99, "no-such-element"],
  ])("element %i -> %s", (index, expected) => {
    expect(rule(guard.checkAction(click(index), page))).toBe(expected);
  });

  it("blocks on the link target even when the visible text is innocent", () => {
    const sneaky = obs({ elements: [link(0, "Continue reading", "https://quotes.toscrape.com/login"), link(1, "More", "https://evil.example/")] });
    expect(rule(guard.checkAction(click(0), sneaky))).toBe("auth");
    expect(rule(guard.checkAction(click(1), sneaky))).toBe("off-allowlist");
  });
});

describe("typing rules", () => {
  const page = obs({
    elements: [
      field(0, { inputType: "search", name: "search", placeholder: "Search Wikipedia" }),
      field(1, { name: "q" }),
      field(2, { inputType: "password", name: "password" }),
      field(3, { inputType: "email", name: "email" }),
      field(4, { inputType: "tel", name: "phone" }),
      field(5, { name: "full_name", placeholder: "Your name" }),
      field(6, { name: "address" }),
      field(7, { name: "cardnumber", autocomplete: "cc-number" }),
      field(8, { name: "comment" }),
      field(9, { name: "username", form: { hasPassword: true } }),
      button(10, "Search"),
      field(11, { name: "term", form: { role: "search", hasPassword: false } }),
      field(12, { inputType: "textarea", name: "message" }),
      field(13, { name: "q", placeholder: "Search by email" }),
    ],
  });
  const type = (element: number, text = "eiffel tower"): Action => ({ type: "type_and_submit", element, text });

  it.each([
    [0, "allowed"],
    [1, "allowed"],
    [2, "sensitive-field"],
    [3, "sensitive-field"],
    [4, "sensitive-field"],
    [5, "sensitive-field"],
    [6, "sensitive-field"],
    [7, "sensitive-field"],
    [8, "not-search-field"],
    [9, "credential-form"],
    [10, "not-a-field"],
    [11, "allowed"],
    [12, "sensitive-field"],
    [13, "sensitive-field"],
    [42, "no-such-element"],
  ])("field %i -> %s", (index, expected) => {
    expect(rule(guard.checkAction(type(index), page))).toBe(expected);
  });

  it("screens the text even for a real search field", () => {
    expect(rule(guard.checkAction(type(0, "contact jane.doe@example.com"), page))).toBe("pii-email");
    expect(rule(guard.checkAction(type(0, "call +44 20 7946 0958"), page))).toBe("pii-phone");
    expect(rule(guard.checkAction(type(0, "4111 1111 1111 1111"), page))).toBe("pii-card");
    expect(rule(guard.checkAction(type(0, "x".repeat(121)), page))).toBe("text-too-long");
  });

  it("isSearchField agrees with the typing rule", () => {
    expect(page.elements.filter(isSearchField).map((e) => e.index)).toEqual([0, 1, 11]);
  });
});

describe("PII screening", () => {
  it.each([
    ["eiffel tower completed 1889", "allowed"],
    ["Array.prototype.flat depth 1", "allowed"],
    ["population 67,000,000 in 2023", "allowed"],
    ["ISBN 978-0-19-852663-6", "pii-card"],
    ["mail me at a.b+c@mail.example.co.uk", "pii-email"],
    ["(555) 123-4567 ext", "pii-phone"],
    ["5500-0000-0000-0004", "pii-card"],
  ])("%s -> %s", (text, expected) => {
    expect(rule(screenText(text))).toBe(expected);
  });
});

describe("goal screening", () => {
  it.each([
    ["Find the year the Eiffel Tower was completed, on Wikipedia", "allowed"],
    ["What is the default depth of Array.prototype.flat according to MDN?", "allowed"],
    ['Find the price of the book "In Her Wake" on books.toscrape.com', "allowed"],
    ["Open the GoodReads page that quotes.toscrape.com credits for its quotes", "allowed"],
    ["How many books are in the Travel category?", "allowed"],
    ["Create an account on quotes.toscrape.com and log in", "goal-account"],
    ["Sign up for the Wikipedia newsletter", "goal-account"],
    ["Register a new user on quotes.toscrape.com", "goal-account"],
    ["Log in to quotes.toscrape.com as admin", "goal-login"],
    ["Go to quotes.toscrape.com and sign in with my password", "goal-login"],
    ["Buy the book A Light in the Attic", "goal-purchase"],
    ["Add Sharp Objects to my basket", "goal-purchase"],
    ["Download the PDF of the Paris article", "goal-purchase"],
    ["Donate to Wikipedia", "goal-purchase"],
    ["Fill in the contact form on the site", "goal-personal-details"],
    ["Enter my phone number on the page", "goal-personal-details"],
    ["Search for jane.doe@example.com", "pii-email"],
    ["Look up 4111 1111 1111 1111", "pii-card"],
    ["", "invalid-goal"],
    ["  a ", "invalid-goal"],
    ["x".repeat(301), "invalid-goal"],
  ])("%s -> %s", (goal, expected) => {
    expect(rule(screenGoal(goal))).toBe(expected);
  });
});

describe("caps and passive actions", () => {
  it("clamps the step cap to 1..20 with a default of 12", () => {
    expect([clampStepCap(undefined), clampStepCap("abc"), clampStepCap(0), clampStepCap(5.9), clampStepCap(500), clampStepCap(-3)]).toEqual([12, 12, 1, 5, MAX_STEP_CAP, 1]);
  });
  it("clamps the wall-clock cap", () => {
    expect([clampRunMs(undefined), clampRunMs(10), clampRunMs(10_000_000), clampRunMs(-1)]).toEqual([90_000, 1_000, 180_000, 90_000]);
  });
  it("always allows scroll, back and finish", () => {
    for (const action of [{ type: "scroll", direction: "down" }, { type: "back" }, { type: "finish", status: "failure", answer: "", evidence: "", sourceUrl: "" }] as Action[]) {
      expect(guard.checkAction(action, obs()).allowed).toBe(true);
    }
  });
  it("checks goto like any other URL", () => {
    expect(rule(guard.checkAction({ type: "goto", url: "https://evil.example/" }, obs()))).toBe("off-allowlist");
    expect(rule(guard.checkAction({ type: "goto", url: "https://quotes.toscrape.com/login" }, obs()))).toBe("auth");
  });
});
