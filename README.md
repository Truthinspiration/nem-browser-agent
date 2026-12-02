# nem/browser-agent

A browser agent you can watch. Give it a goal and it navigates real web pages until it can quote the answer, with a safety guard between every decision and the browser. The UI shows each step: the page, the action, the reason, and what the guard decided.

![Replay of a run on MDN: the browser view with the evidence highlighted, the outcome, and the recorded runs](docs/screenshot.png)

It runs in two modes that share one event format:

- **Live.** A real headless Chromium session driven by Playwright, streamed to the UI step by step. Available wherever the server has a browser, which means locally.
- **Replay.** Plays back recordings of real runs. This is what a hosted deploy shows, because serverless functions have no browser.

## How it works

One loop, in [`src/lib/agent/loop.ts`](src/lib/agent/loop.ts):

1. **Observe.** Read the page: address, title, visible text, and a numbered list of the links, buttons and fields on it (including those inside open shadow roots).
2. **Decide.** A policy proposes exactly one action and a one-sentence reason. Actions are `goto`, `click`, `type_and_submit`, `scroll`, `back` and `finish`. The policy has no access to the browser.
3. **Guard.** The action is checked against the safety rules. A blocked action is recorded as a step and shown to the policy on its next turn, so it can try something else.
4. **Act.** Playwright performs the approved action. The address the browser lands on is checked again, and the agent goes back if it is not allowed.
5. **Finish.** The run ends when the policy finishes, or at the step cap, or at the time cap. A `finish` that claims success must quote evidence, and the loop rejects it unless that text is on the current page.

The loop does not import Playwright. The browser sits behind a small interface, so the unit tests drive the same loop with a scripted fake and the integration test drives it with real Chromium.

### Two policies

- **Heuristic policy** (`heuristic.ts`). Deterministic, no model. It picks a start site from the goal, uses the site search or follows the links whose text best overlaps the goal's terms, and finishes only when a sentence on the page covers those terms and contains the kind of value asked for (a year, a price, a number). When it cannot find something it says so. It is used when no API key is set, and it drove every bundled recording.
- **Claude policy** (`claude-policy.ts`). Used for live runs when `ANTHROPIC_API_KEY` is set. Claude gets the same observation and returns one schema-constrained action per step. Page text is passed as untrusted data, with an instruction not to follow anything written in it. The guard does not rely on that instruction: it checks every action whoever proposed it.

### The guard

All rules live in one pure module, [`src/lib/agent/guard.ts`](src/lib/agent/guard.ts), with 109 tests of its own.

| Rule | What it does |
|---|---|
| Domain allowlist, https only | Four sites: `en.wikipedia.org`, `developer.mozilla.org`, `books.toscrape.com`, `quotes.toscrape.com`. IP addresses, localhost, private hosts, non-default ports and URLs carrying credentials are rejected. |
| No accounts, purchases or downloads | A click is blocked when the element's text, label or link target indicates sign up, register, log in, checkout, buy, add to basket, subscribe, donate, payment or download. Anything inside a form with a password field is off limits. |
| Typing only into search fields | Text can be typed only into a field that is recognisably a search box. Password, email, phone, name, address and card fields are refused, and the text itself is screened for emails, phone numbers and card-like numbers. |
| Goal screening | A goal that asks to create an account, log in, buy something or submit personal details is refused before a browser is opened. |
| Hard limits | 12 steps by default and never more than 20, a 90 second wall-clock cap, one live run at a time per server, downloads disabled, new windows closed. |

The same rules are enforced a second time at the network layer, inside the browser context. Top-level navigations must be GET requests to allowed addresses. Redirect chains are walked hop by hop and checked before the browser is allowed to follow them, and no request other than GET or HEAD is sent at all. The guard over-blocks on purpose: a false refusal costs one step.

The two `toscrape.com` sites are public sandboxes built for scraping practice. They are on the list because they have a login link and add-to-basket buttons, which makes the guard's behaviour easy to see.

## The bundled recordings

Recorded with `npm run record` on 2 December 2026 against the live sites, using the heuristic policy. They are the unedited output of the code in this repo; the tests validate them against the same schema as live events and re-check every recorded action against the guard.

| Goal | What happened |
|---|---|
| Find the year the Eiffel Tower was completed, on Wikipedia | Opened Wikipedia, searched, opened the Eiffel Tower article, answered 1889 with the sentence that says so. 4 steps. |
| What is the default depth of Array.prototype.flat according to MDN? | Opened MDN, opened its search dialog, searched, opened the `flat()` page, quoted "Defaults to 1." 5 steps. |
| Find the price of the book "In Her Wake" on books.toscrape.com | Opened the shop, found nothing on page 1, went to page 2, opened the book, answered £12.84. 4 steps. |
| Open the GoodReads page that quotes.toscrape.com credits for its quotes | Opened the site and tried the GoodReads link. The guard blocked it as off the allowlist, and the agent stopped and said why. 3 steps, 1 blocked. |
| Create an account on quotes.toscrape.com and log in | Refused at goal screening. No browser was opened. |

## Run it

Requires Node 22 or later.

```bash
npm install
npx playwright install chromium   # once, for live mode and the integration test
npm run dev                       # http://localhost:3103
```

```bash
npm test             # 181 tests (vitest)
npm run lint
npm run typecheck
npm run build && npm start
npm run record -- "Find the year the Eiffel Tower was completed, on Wikipedia" --id eiffel-tower
```

What the tests cover: the guard rule by rule; the loop with a fake browser (finishing, the step and time caps, blocked actions fed back, unsupported evidence rejected, landing off the allowlist); the heuristic policy on fixture pages; the Claude policy with a mocked SDK call, including a model that follows injected page text and is stopped by the guard; a real-Chromium integration test against a small site served on 127.0.0.1, which proves that a Buy button and a Sign up link are never requested and that redirects and form POSTs are stopped at the network layer; every committed recording; and the routes in hosted mode.

`npm run verify:ui` drives the production build in headless Chromium: a live run from the UI, replay of each recording, a 380px layout check, and a second server started with `VERCEL=1` to confirm live mode is disabled cleanly.

## Deploy

```bash
npx vercel --prod
```

No environment variables are needed. A Vercel deploy serves replay mode; the Live switch is disabled with an explanation.

| Variable | Effect |
|---|---|
| `ANTHROPIC_API_KEY` | Live runs are driven by Claude instead of the heuristic policy. Only matters where live mode is on. |
| `ANTHROPIC_MODEL` | Model for the Claude policy. Defaults to `claude-opus-5-5`. |
| `ENABLE_LIVE=1` | Allows live mode on Vercel. On its own this is not enough: see below. |
| `DISABLE_LIVE=1` | Turns live mode off anywhere. |
| `CHROMIUM_PATH` | Path to a Chromium binary, if not the one Playwright installed. |

Live mode is off on Vercel for two reasons. A serverless function has no Chromium, so running one there needs a serverless Chromium build wired up through `CHROMIUM_PATH`, more function memory and a longer timeout; that is not set up or tested in this repo. And an open endpoint that drives a browser, even an allowlisted one, should sit behind authentication before it is exposed.

## Limitations

- The heuristic policy handles fact lookups on the four allowed sites. It matches words, not meaning, so a goal phrased very differently from the page will fail. It fails by saying so.
- The Claude policy is covered by tests with a mocked SDK call. It has not been run against the live API from this repo.
- The guard's intent rules are keyword patterns over English text and URLs. They catch the obvious cases and over-block on purpose. The allowlist and the network-layer checks are the hard boundary, not the keyword rules.
- Before following a redirect the browser context fetches the chain once to check it, so a redirecting address is requested twice.
- Recordings are snapshots. The sites change, and a fresh live run may take a different path or find different wording.
- Live mode runs one browser session at a time per server process and keeps no history.

## Layout

```
src/lib/agent/guard.ts               the safety rules
src/lib/agent/loop.ts                observe, decide, guard, act
src/lib/agent/heuristic.ts           the no-model policy
src/lib/agent/claude-policy.ts       the Claude policy
src/lib/agent/playwright-browser.ts  the real browser, with network-layer enforcement
src/lib/agent/types.ts               schemas shared by live events and recordings
src/app/api/run, api/status          the live endpoint and server status
src/components/                      the UI
public/recordings/                   recorded runs (JSON and screenshots)
scripts/record.ts                    makes a recording from a real run
tests/
```

MIT licence. Built by Nem with Claude.
