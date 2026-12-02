import { existsSync } from "node:fs";
import { DEFAULT_ALLOWLIST, DEFAULT_MAX_RUN_MS, DEFAULT_STEP_CAP, MAX_STEP_CAP } from "@/lib/agent/guard";
import type { Status } from "@/lib/agent/types";
import { selectPolicy } from "./policy";

export interface LiveAvailability {
  available: boolean;
  reason: string;
  executablePath?: string;
}

/**
 * Live browsing needs a Chromium binary on the server, and is switched off on
 * Vercel unless explicitly enabled: serverless functions ship no browser, and an
 * open endpoint that drives a browser is something to put behind auth first.
 */
export async function liveAvailability(env: NodeJS.ProcessEnv = process.env): Promise<LiveAvailability> {
  if (env.VERCEL && env.ENABLE_LIVE !== "1") {
    return { available: false, reason: "Live browsing is off in this hosted deploy: there is no browser on the server. Replay shows recorded real runs. Clone the repo to run it live." };
  }
  if (env.DISABLE_LIVE === "1") return { available: false, reason: "Live browsing is switched off on this server (DISABLE_LIVE=1)." };
  try {
    const { chromium } = await import("playwright");
    const executablePath = env.CHROMIUM_PATH || chromium.executablePath();
    if (!executablePath || !existsSync(executablePath)) {
      return { available: false, reason: "No Chromium binary was found on the server. Run: npx playwright install chromium" };
    }
    return { available: true, reason: "Headless Chromium is available on this server.", executablePath };
  } catch {
    return { available: false, reason: "Playwright could not be loaded on the server." };
  }
}

export async function serverStatus(env: NodeJS.ProcessEnv = process.env): Promise<Status> {
  const live = await liveAvailability(env);
  return {
    live: { available: live.available, reason: live.reason },
    policy: selectPolicy(env).info,
    limits: { stepCap: DEFAULT_STEP_CAP, maxStepCap: MAX_STEP_CAP, maxRunMs: DEFAULT_MAX_RUN_MS },
    allowlist: [...DEFAULT_ALLOWLIST],
  };
}

/** One live run at a time per server process. */
let busy = false;
export function acquireRun(): (() => void) | null {
  if (busy) return null;
  busy = true;
  let released = false;
  return () => {
    if (!released) {
      released = true;
      busy = false;
    }
  };
}

/** Fixed-window rate limiter, per key, in memory. */
export function createRateLimiter(limit: number, windowMs: number, now: () => number = Date.now) {
  const windows = new Map<string, { start: number; count: number }>();
  return (key: string): boolean => {
    const t = now();
    const w = windows.get(key);
    if (!w || t - w.start >= windowMs) {
      windows.set(key, { start: t, count: 1 });
      return true;
    }
    w.count += 1;
    return w.count <= limit;
  };
}
