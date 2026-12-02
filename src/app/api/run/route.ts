import { randomUUID } from "node:crypto";
import { z } from "zod";
import { clampStepCap, createGuard, DEFAULT_MAX_RUN_MS, DEFAULT_STEP_CAP, MAX_GOAL_LENGTH } from "@/lib/agent/guard";
import { runAgent } from "@/lib/agent/loop";
import type { RunEvent } from "@/lib/agent/types";
import { acquireRun, createRateLimiter, liveAvailability } from "@/lib/server/live";
import { selectPolicy } from "@/lib/server/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const BodySchema = z.object({ goal: z.string().min(1).max(MAX_GOAL_LENGTH), stepCap: z.number().optional() });
const allow = createRateLimiter(6, 60_000);
const refuse = (status: number, error: string) => Response.json({ error }, { status });

export async function POST(request: Request) {
  const live = await liveAvailability();
  if (!live.available) return refuse(503, live.reason);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return refuse(400, "Body must be JSON.");
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return refuse(400, `Send a goal of 1 to ${MAX_GOAL_LENGTH} characters.`);

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!allow(ip)) return refuse(429, "Too many runs. Try again in a minute.");
  const release = acquireRun();
  if (!release) return refuse(409, "Another live run is in progress on this server. Wait for it to finish.");

  const guard = createGuard();
  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort(), { once: true });
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: RunEvent) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          abort.abort();
        }
      };
      try {
        const { launchPlaywrightBrowser } = await import("@/lib/agent/playwright-browser");
        await runAgent({
          id: randomUUID(),
          goal: parsed.data.goal.trim(),
          policy: selectPolicy(),
          guard,
          openBrowser: () => launchPlaywrightBrowser({ guard, executablePath: live.executablePath }),
          stepCap: clampStepCap(parsed.data.stepCap ?? DEFAULT_STEP_CAP),
          maxRunMs: DEFAULT_MAX_RUN_MS,
          emit,
          signal: abort.signal,
        });
      } finally {
        release();
        try {
          controller.close();
        } catch {
          // closed by cancel
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
