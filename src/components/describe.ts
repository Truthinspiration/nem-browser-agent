import type { Outcome, Step } from "@/lib/agent/types";

export function actionLabel(step: Step): string {
  const a = step.action;
  switch (a.type) {
    case "goto":
      return `Open ${a.url.replace(/^https?:\/\//, "")}`;
    case "click":
      return `Click "${step.target?.text || "element"}"`;
    case "type_and_submit":
      return `Search for "${a.text}"`;
    case "scroll":
      return `Scroll ${a.direction}`;
    case "back":
      return "Go back";
    case "finish":
      return a.status === "success" ? "Finish: answer found" : "Finish: give up";
  }
}

export type StepTone = "ok" | "blocked" | "failed" | "done";
export function stepTone(step: Step): StepTone {
  if (!step.guard.allowed) return "blocked";
  if (!step.result.ok || (step.action.type === "finish" && step.action.status === "failure")) return "failed";
  return step.action.type === "finish" && step.action.status === "success" ? "done" : "ok";
}

/** The address of the page shown in the step's screenshot. */
export function shownUrl(step: Step): string {
  const before = step.action.type === "click" || step.action.type === "type_and_submit" || step.action.type === "finish" || !step.guard.allowed;
  return before ? step.url : step.result.url || step.url;
}

export const OUTCOME_LABEL: Record<Outcome["status"], string> = {
  success: "Goal reached",
  failure: "Not found",
  refused: "Goal refused",
  step_cap: "Step limit reached",
  time_cap: "Time limit reached",
  error: "Error",
};

export const OUTCOME_CLASS: Record<Outcome["status"], string> = {
  success: "border-acid/50 text-acid",
  failure: "border-warn/50 text-warn",
  refused: "border-fail/50 text-fail",
  step_cap: "border-warn/50 text-warn",
  time_cap: "border-warn/50 text-warn",
  error: "border-fail/50 text-fail",
};

export const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
