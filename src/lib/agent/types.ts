import { z } from "zod";

/**
 * Shared schemas. Live events streamed from /api/run and the recordings in
 * public/recordings are validated with exactly these types.
 */

export const ActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("goto"), url: z.string().min(1).max(2000) }),
  z.object({ type: z.literal("click"), element: z.number().int().min(0) }),
  z.object({
    type: z.literal("type_and_submit"),
    element: z.number().int().min(0),
    text: z.string().min(1).max(200),
  }),
  z.object({ type: z.literal("scroll"), direction: z.enum(["down", "up"]) }),
  z.object({ type: z.literal("back") }),
  z.object({
    type: z.literal("finish"),
    status: z.enum(["success", "failure"]),
    answer: z.string().max(2000),
    evidence: z.string().max(2000),
    sourceUrl: z.string().max(2000),
  }),
]);
export type Action = z.infer<typeof ActionSchema>;
export type FinishAction = Extract<Action, { type: "finish" }>;
export type BrowserAction = Exclude<Action, { type: "finish" }>;

export const DecisionSchema = z.object({
  action: ActionSchema,
  reason: z.string().max(600),
});
export type Decision = z.infer<typeof DecisionSchema>;

export const PageElementSchema = z.object({
  index: z.number().int().min(0),
  tag: z.string(),
  role: z.enum(["link", "button", "input", "other"]),
  text: z.string(),
  /** aria-label, title attribute, image alt text or associated <label>. */
  label: z.string().optional(),
  href: z.string().optional(),
  inputType: z.string().optional(),
  name: z.string().optional(),
  placeholder: z.string().optional(),
  autocomplete: z.string().optional(),
  ariaRole: z.string().optional(),
  form: z
    .object({
      role: z.string().optional(),
      action: z.string().optional(),
      hasPassword: z.boolean(),
    })
    .optional(),
});
export type PageElement = z.infer<typeof PageElementSchema>;

export const ObservationSchema = z.object({
  url: z.string(),
  title: z.string(),
  heading: z.string(),
  text: z.string(),
  elements: z.array(PageElementSchema),
});
export type Observation = z.infer<typeof ObservationSchema>;

export const BoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});
export type Box = z.infer<typeof BoxSchema>;

export const GuardDecisionSchema = z.object({
  allowed: z.boolean(),
  /** Identifier of the rule that fired, when blocked. */
  rule: z.string().optional(),
  message: z.string().optional(),
});
export type GuardDecision = z.infer<typeof GuardDecisionSchema>;

export const StepSchema = z.object({
  index: z.number().int().min(1),
  /** The page the agent was looking at when it decided. */
  url: z.string(),
  title: z.string(),
  reason: z.string(),
  action: ActionSchema,
  /** The element the action referred to, if any. */
  target: z
    .object({ role: z.string(), text: z.string(), href: z.string().optional() })
    .optional(),
  guard: GuardDecisionSchema,
  result: z.object({
    ok: z.boolean(),
    message: z.string(),
    /** URL after the action. */
    url: z.string(),
  }),
  /** Viewport-relative box of the element acted on (or the evidence, on finish). */
  box: BoxSchema.optional(),
  viewport: z.object({ width: z.number(), height: z.number() }),
  /** A data: URL in live events; a file name next to run.json in recordings. */
  screenshot: z.string().optional(),
  /** Milliseconds since the run started. */
  elapsedMs: z.number().min(0),
});
export type Step = z.infer<typeof StepSchema>;

export const PolicyInfoSchema = z.object({
  kind: z.enum(["heuristic", "claude"]),
  label: z.string(),
  model: z.string().optional(),
});
export type PolicyInfo = z.infer<typeof PolicyInfoSchema>;

export const OutcomeSchema = z.object({
  status: z.enum(["success", "failure", "refused", "step_cap", "time_cap", "error"]),
  answer: z.string(),
  evidence: z.string(),
  sourceUrl: z.string(),
  /** Plain-language explanation of how the run ended. */
  message: z.string(),
  /** Guard rule, for refused goals. */
  rule: z.string().optional(),
  stepsUsed: z.number().int().min(0),
  stepCap: z.number().int().min(1),
  durationMs: z.number().min(0),
});
export type Outcome = z.infer<typeof OutcomeSchema>;

export const RunMetaSchema = z.object({
  id: z.string(),
  goal: z.string(),
  policy: PolicyInfoSchema,
  startedAt: z.string(),
  stepCap: z.number().int().min(1),
  maxRunMs: z.number().int().min(1),
  allowlist: z.array(z.string()),
});
export type RunMeta = z.infer<typeof RunMetaSchema>;

export const RunEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("start"), meta: RunMetaSchema }),
  z.object({ type: z.literal("step"), step: StepSchema }),
  z.object({ type: z.literal("end"), outcome: OutcomeSchema }),
]);
export type RunEvent = z.infer<typeof RunEventSchema>;

export const RecordingSchema = z.object({
  version: z.literal(1),
  recordedAt: z.string(),
  meta: RunMetaSchema,
  steps: z.array(StepSchema),
  outcome: OutcomeSchema,
});
export type Recording = z.infer<typeof RecordingSchema>;

export const RecordingIndexSchema = z.array(
  z.object({
    id: z.string(),
    goal: z.string(),
    policy: PolicyInfoSchema,
    status: OutcomeSchema.shape.status,
    steps: z.number().int().min(0),
    blocked: z.number().int().min(0),
    recordedAt: z.string(),
  }),
);
export type RecordingIndex = z.infer<typeof RecordingIndexSchema>;

export const StatusSchema = z.object({
  live: z.object({ available: z.boolean(), reason: z.string() }),
  /** The policy that would drive a live run on this server. */
  policy: PolicyInfoSchema,
  limits: z.object({
    stepCap: z.number(),
    maxStepCap: z.number(),
    maxRunMs: z.number(),
  }),
  allowlist: z.array(z.string()),
});
export type Status = z.infer<typeof StatusSchema>;

/** Pages visited, in order, without consecutive duplicates. */
export function pagesVisited(steps: Step[]): { url: string; title: string }[] {
  const pages: { url: string; title: string }[] = [];
  const seen = new Set<string>();
  for (const step of steps) {
    if (!step.url || step.url === "about:blank" || seen.has(step.url)) continue;
    seen.add(step.url);
    pages.push({ url: step.url, title: step.title });
  }
  return pages;
}
