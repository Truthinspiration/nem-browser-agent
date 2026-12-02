import type { ActResult, AgentBrowser } from "@/lib/agent/browser";
import type { BrowserAction, Observation, PageElement, RunEvent, Step } from "@/lib/agent/types";

export function el(index: number, partial: Partial<PageElement>): PageElement {
  return { index, tag: partial.role === "input" ? "input" : partial.role === "button" ? "button" : "a", role: "link", text: "", ...partial };
}
export const link = (index: number, text: string, href: string, extra: Partial<PageElement> = {}) => el(index, { role: "link", text, href, ...extra });
export const button = (index: number, text: string, extra: Partial<PageElement> = {}) => el(index, { role: "button", text, ...extra });
export const field = (index: number, extra: Partial<PageElement> = {}) => el(index, { role: "input", inputType: "text", ...extra });

export function obs(partial: Partial<Observation> = {}): Observation {
  return { url: "https://en.wikipedia.org/wiki/Main_Page", title: "Wikipedia", heading: "Main Page", text: "", elements: [], ...partial };
}

export interface FakePage {
  observation: Observation;
  /** Where each action leads, keyed by "click:3", "goto:<url>", "type:<text>", "back", "scroll". */
  next?: Record<string, string>;
}

/** A scripted site: a map of pages and the transitions between them. No real browser. */
export class FakeBrowser implements AgentBrowser {
  current: string;
  acted: BrowserAction[] = [];
  closed = false;
  private trail: string[] = [];
  constructor(
    private pages: Record<string, FakePage>,
    start = "blank",
  ) {
    this.current = start;
  }
  private page(): FakePage {
    return this.pages[this.current] ?? { observation: obs({ url: "about:blank", title: "", heading: "" }) };
  }
  url = () => this.page().observation.url;
  viewport = () => ({ width: 1280, height: 800 });
  observe = async () => this.page().observation;
  locate = async () => ({ x: 10, y: 10, width: 100, height: 20 });
  locateText = async () => ({ x: 10, y: 40, width: 300, height: 20 });
  screenshot = async () => "data:image/jpeg;base64,AAAA";
  close = async () => {
    this.closed = true;
  };
  async act(action: BrowserAction): Promise<ActResult> {
    this.acted.push(action);
    if (action.type === "back") {
      this.current = this.trail.pop() ?? this.current;
      return { ok: true, message: "back" };
    }
    const key = action.type === "click" ? `click:${action.element}` : action.type === "goto" ? `goto:${action.url}` : action.type === "type_and_submit" ? `type:${action.text}` : "scroll";
    const to = this.page().next?.[key];
    if (!to) return action.type === "scroll" ? { ok: true, message: "Scrolled." } : { ok: false, message: "Nothing happened." };
    this.trail.push(this.current);
    this.current = to;
    return { ok: true, message: `Now at ${this.url()}` };
  }
}

export function collector() {
  const events: RunEvent[] = [];
  return {
    events,
    emit: (event: RunEvent) => {
      events.push(event);
    },
    steps: (): Step[] => events.flatMap((e) => (e.type === "step" ? [e.step] : [])),
  };
}
