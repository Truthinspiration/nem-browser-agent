/**
 * npm run record -- "<goal>" [--id my-run] [--steps 12]
 * Runs the agent for real in headless Chromium and saves the run under
 * public/recordings/<id>/ (run.json plus one JPEG per step), then updates index.json.
 * Recordings are the unedited output of this script.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { clampStepCap, createGuard, DEFAULT_MAX_RUN_MS, DEFAULT_STEP_CAP } from "../src/lib/agent/guard";
import { runAgent } from "../src/lib/agent/loop";
import { launchPlaywrightBrowser } from "../src/lib/agent/playwright-browser";
import { RecordingIndexSchema, RecordingSchema, type Outcome, type Recording, type RunMeta, type Step } from "../src/lib/agent/types";
import { selectPolicy } from "../src/lib/server/policy";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const idArg = flag("id");
const stepCap = clampStepCap(flag("steps") ?? DEFAULT_STEP_CAP);
const goal = args.join(" ").trim();
if (!goal) {
  console.error('Usage: npm run record -- "<goal>" [--id my-run] [--steps 12]');
  process.exit(1);
}
const id = (idArg ?? goal.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48)) || "run";
const dir = path.join(root, "public", "recordings", id);
await rm(dir, { recursive: true, force: true });
await mkdir(dir, { recursive: true });

const guard = createGuard();
let meta: RunMeta | undefined;
let outcome: Outcome | undefined;
const steps: Step[] = [];

await runAgent({
  id,
  goal,
  policy: selectPolicy(),
  guard,
  openBrowser: () => launchPlaywrightBrowser({ guard }),
  stepCap,
  maxRunMs: DEFAULT_MAX_RUN_MS,
  emit: async (event) => {
    if (event.type === "start") meta = event.meta;
    if (event.type === "end") outcome = event.outcome;
    if (event.type === "step") {
      const step = { ...event.step };
      if (step.screenshot?.startsWith("data:image/jpeg;base64,")) {
        const file = `step-${String(step.index).padStart(2, "0")}.jpg`;
        await writeFile(path.join(dir, file), Buffer.from(step.screenshot.split(",")[1]!, "base64"));
        step.screenshot = file;
      }
      steps.push(step);
      const verdict = step.guard.allowed ? (step.result.ok ? "ok" : "failed") : `BLOCKED (${step.guard.rule})`;
      console.log(`${String(step.index).padStart(2)}. ${step.action.type.padEnd(15)} ${verdict.padEnd(22)} ${step.target?.text?.slice(0, 50) ?? ("url" in step.action ? step.action.url : "")}`);
      console.log(`      ${step.reason}`);
    }
  },
});

if (!meta || !outcome) throw new Error("the run produced no outcome");
const recording: Recording = RecordingSchema.parse({ version: 1, recordedAt: new Date().toISOString(), meta, steps, outcome });
await writeFile(path.join(dir, "run.json"), `${JSON.stringify(recording, null, 1)}\n`);

const indexPath = path.join(root, "public", "recordings", "index.json");
const existing = RecordingIndexSchema.parse(JSON.parse(await readFile(indexPath, "utf8").catch(() => "[]")));
const entry = {
  id,
  goal,
  policy: meta.policy,
  status: outcome.status,
  steps: steps.length,
  blocked: steps.filter((s) => !s.guard.allowed).length,
  recordedAt: recording.recordedAt,
};
const index = [...existing.filter((e) => e.id !== id), entry];
await writeFile(indexPath, `${JSON.stringify(index, null, 1)}\n`);

console.log(`\n${outcome.status.toUpperCase()}: ${outcome.message}`);
if (outcome.answer) console.log(`answer:   ${outcome.answer}\nevidence: ${outcome.evidence}\nsource:   ${outcome.sourceUrl}`);
console.log(`saved public/recordings/${id}/ (${steps.length} steps, ${(outcome.durationMs / 1000).toFixed(1)} s)`);
