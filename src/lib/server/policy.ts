import { createClaudePolicy } from "@/lib/agent/claude-policy";
import { createHeuristicPolicy } from "@/lib/agent/heuristic";
import type { Policy } from "@/lib/agent/policy";

/** Claude drives live runs when a key is configured; otherwise the deterministic heuristic does. */
export function selectPolicy(env: NodeJS.ProcessEnv = process.env): Policy {
  return env.ANTHROPIC_API_KEY ? createClaudePolicy() : createHeuristicPolicy();
}
