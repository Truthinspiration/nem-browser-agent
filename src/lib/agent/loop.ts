import type { AgentBrowser } from "./browser";
import type { Guard } from "./guard";
import { findElement } from "./guard";
import type { Policy } from "./policy";
import { containsQuote } from "./text";
import type { Action, Box, Decision, GuardDecision, Observation, Outcome, RunEvent, RunMeta, Step } from "./types";

export interface RunOptions {
  id: string;
  goal: string;
  policy: Policy;
  guard: Guard;
  /** Called only after the goal has passed screening, so a refused goal never opens a browser. */
  openBrowser: () => Promise<AgentBrowser>;
  stepCap: number;
  maxRunMs: number;
  emit: (event: RunEvent) => void | Promise<void>;
  signal?: AbortSignal;
  now?: () => number;
}

const describeAction = (action: Action, observation: Observation): Step["target"] => {
  if (action.type !== "click" && action.type !== "type_and_submit") return undefined;
  const el = findElement(observation, action.element);
  return el ? { role: el.role, text: (el.text || el.label || el.placeholder || el.name || "").slice(0, 160), href: el.href } : undefined;
};

/**
 * The agent loop: observe, decide, guard, act, repeat. Every decision becomes a
 * step, including the ones the guard blocks, and the policy sees those in its
 * history on the next turn. The loop ends on `finish`, on the step cap, on the
 * wall-clock cap, or on an error, and always emits exactly one `end` event.
 */
export async function runAgent(options: RunOptions): Promise<Outcome> {
  const { goal, policy, guard, stepCap, maxRunMs, emit, signal } = options;
  const now = options.now ?? Date.now;
  const started = now();
  const elapsed = () => now() - started;
  const steps: Step[] = [];

  const meta: RunMeta = {
    id: options.id,
    goal,
    policy: policy.info,
    startedAt: new Date(started).toISOString(),
    stepCap,
    maxRunMs,
    allowlist: [...guard.allowlist],
  };
  await emit({ type: "start", meta });

  const end = async (partial: Pick<Outcome, "status" | "message"> & Partial<Outcome>): Promise<Outcome> => {
    const outcome: Outcome = {
      answer: "",
      evidence: "",
      sourceUrl: "",
      stepsUsed: steps.length,
      stepCap,
      durationMs: elapsed(),
      ...partial,
    };
    await emit({ type: "end", outcome });
    return outcome;
  };

  const screened = guard.screenGoal(goal);
  if (!screened.allowed) {
    return end({ status: "refused", message: screened.message ?? "The goal was refused.", rule: screened.rule });
  }

  let browser: AgentBrowser | undefined;
  try {
    browser = await options.openBrowser();
    const page = browser;

    const record = async (step: Omit<Step, "index" | "elapsedMs" | "viewport">) => {
      const full: Step = { ...step, index: steps.length + 1, viewport: page.viewport(), elapsedMs: elapsed() };
      // The policy's history does not need the image bytes.
      steps.push({ ...full, screenshot: undefined });
      await emit({ type: "step", step: full });
    };

    while (steps.length < stepCap) {
      if (signal?.aborted) return await end({ status: "error", message: "The run was cancelled." });
      if (elapsed() >= maxRunMs) {
        return await end({ status: "time_cap", message: `Stopped at the ${Math.round(maxRunMs / 1000)} second time limit without reaching the goal.` });
      }

      const observation = await page.observe();
      let decision: Decision;
      try {
        decision = await policy.decide({ goal, observation, history: steps, stepIndex: steps.length + 1, stepCap });
      } catch (error) {
        return await end({ status: "error", message: `The policy failed to produce an action: ${error instanceof Error ? error.message : String(error)}` });
      }
      const { action, reason } = decision;
      const base = { url: observation.url, title: observation.title, reason, action, target: describeAction(action, observation) };

      if (action.type === "finish") {
        // A success must quote text that is actually on the page in front of the agent.
        if (action.status === "success" && !containsQuote(observation.text, action.evidence)) {
          await record({
            ...base,
            guard: { allowed: true },
            result: { ok: false, message: "Finish rejected: the evidence quote is not on the current page.", url: observation.url },
            screenshot: await page.screenshot(),
          });
          continue;
        }
        const box = action.status === "success" ? await page.locateText(action.evidence) : undefined;
        await record({
          ...base,
          guard: { allowed: true },
          result: { ok: true, message: action.status === "success" ? "Goal reached." : "The agent gave up.", url: observation.url },
          box,
          screenshot: await page.screenshot(),
        });
        return await end({
          status: action.status,
          answer: action.answer,
          evidence: action.evidence,
          sourceUrl: action.status === "success" ? observation.url : action.sourceUrl,
          message: action.status === "success" ? "The agent found an answer and quoted the text that supports it." : reason,
        });
      }

      const verdict: GuardDecision = guard.checkAction(action, observation);
      const hasTarget = action.type === "click" || action.type === "type_and_submit";
      let box: Box | undefined;
      let screenshot: string | undefined;
      if (hasTarget) {
        // Capture the page as the agent saw it, with the element it chose.
        box = await page.locate(action.element);
        screenshot = await page.screenshot();
      }

      if (!verdict.allowed) {
        await record({
          ...base,
          guard: verdict,
          result: { ok: false, message: `Blocked by the guard: ${verdict.message ?? verdict.rule}`, url: observation.url },
          box,
          screenshot: screenshot ?? (await page.screenshot()),
        });
        continue;
      }

      let result = await page.act(action);
      // Check where the browser actually ended up: a redirect can leave the allowlist.
      const landed = page.url();
      const landing = landed === "about:blank" ? ({ allowed: true } as GuardDecision) : guard.checkUrl(landed);
      let guardRecord: GuardDecision = verdict;
      if (!landing.allowed) {
        await page.act({ type: "back" });
        guardRecord = landing;
        result = { ok: false, message: `Blocked after navigation: ${landing.message ?? landing.rule} The agent went back.` };
      }
      await record({
        ...base,
        guard: guardRecord,
        result: { ...result, url: page.url() },
        box,
        screenshot: screenshot ?? (await page.screenshot()),
      });
    }

    return await end({ status: "step_cap", message: `Stopped at the ${stepCap}-step limit without reaching the goal.` });
  } catch (error) {
    return await end({ status: "error", message: signal?.aborted ? "The run was cancelled." : `The run failed: ${error instanceof Error ? error.message : String(error)}` });
  } finally {
    await browser?.close().catch(() => undefined);
  }
}
