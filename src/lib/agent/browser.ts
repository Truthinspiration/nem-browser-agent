import type { Box, BrowserAction, Observation } from "./types";

export interface ActResult {
  ok: boolean;
  message: string;
}

/**
 * Everything the loop needs from a browser. The loop never imports Playwright:
 * the real implementation is in playwright-browser.ts and tests use a fake.
 */
export interface AgentBrowser {
  observe(): Promise<Observation>;
  /** Performs one already-approved action. Must not throw for ordinary page failures. */
  act(action: BrowserAction): Promise<ActResult>;
  url(): string;
  viewport(): { width: number; height: number };
  /** Scrolls the element into view and returns its viewport-relative box. */
  locate(elementIndex: number): Promise<Box | undefined>;
  /** Scrolls the first occurrence of the quote into view and returns its box. */
  locateText(quote: string): Promise<Box | undefined>;
  /** JPEG as a data: URL, or undefined if the page cannot be captured. */
  screenshot(): Promise<string | undefined>;
  close(): Promise<void>;
}
