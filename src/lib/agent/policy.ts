import type { Decision, Observation, PolicyInfo, Step } from "./types";

export interface PolicyInput {
  goal: string;
  observation: Observation;
  /** Steps taken so far, including blocked ones (screenshots stripped). */
  history: Step[];
  /** 1-based index of the step being decided. */
  stepIndex: number;
  stepCap: number;
}

/**
 * A policy looks at the current page and proposes exactly one action with a
 * short reason. It has no access to the browser: the loop runs the action only
 * after the guard approves it.
 */
export interface Policy {
  readonly info: PolicyInfo;
  decide(input: PolicyInput): Promise<Decision>;
}
