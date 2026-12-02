"use client";

import { useState } from "react";
import { MAX_GOAL_LENGTH } from "@/lib/agent/guard";
import { OUTCOME_CLASS, OUTCOME_LABEL } from "./describe";
import { OutcomeCard, PagesVisited, StepTimeline } from "./Panels";
import { useAgent } from "./useAgent";
import { Viewport } from "./Viewport";

const EXAMPLES = [
  "Find the year the Eiffel Tower was completed, on Wikipedia",
  "What is the default depth of Array.prototype.flat according to MDN?",
  'Find the price of the book "In Her Wake" on books.toscrape.com',
  "Open the GoodReads page that quotes.toscrape.com credits for its quotes",
  "Create an account on quotes.toscrape.com and log in",
];

export function Workspace() {
  const agent = useAgent();
  const { status, recordings, mode, run, revealed, cursor } = agent;
  const [goal, setGoal] = useState(EXAMPLES[0]!);

  const liveOk = status?.live.available ?? false;
  const shown = run.steps.slice(0, revealed);
  const step = shown[Math.min(cursor, shown.length - 1)] ?? null;
  const blocked = shown.filter((s) => !s.guard.allowed).length;
  const hasRun = run.meta !== null;
  const policy = run.meta?.policy ?? status?.policy;

  const badge = !status
    ? { dot: "bg-dim", text: "Connecting" }
    : mode === "live"
      ? { dot: "bg-acid", text: `Live: headless Chromium on this server · ${status.policy.label}` }
      : { dot: "bg-info", text: `Replay of recorded real runs${run.meta ? ` · ${run.meta.policy.label}` : ""}${liveOk ? "" : " · live browsing is off here"}` };

  const placeholder = agent.running
    ? "Launching the browser"
    : run.outcome?.status === "refused"
      ? "The goal was refused before a browser was opened."
      : mode === "live"
        ? "Give the agent a goal. The browser will appear here."
        : "Choose a recorded run to replay it.";

  return (
    <div>
      <p className="chip max-w-full whitespace-normal py-1 text-dim" role="status">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${badge.dot}`} />
        {badge.text}
      </p>

      <div className="mt-6 grid gap-5 lg:grid-cols-[20rem_1fr]">
        <div className="space-y-5">
          <section className="panel p-4" aria-label="Run controls">
            <div className="flex gap-1.5" role="group" aria-label="Mode">
              {(["live", "replay"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  disabled={m === "live" && !liveOk}
                  onClick={() => agent.setMode(m)}
                  className={`btn flex-1 py-1.5 capitalize ${mode === m ? "border-acid text-acid" : "text-dim"}`}
                >
                  {m}
                </button>
              ))}
            </div>
            {status && !liveOk && <p className="mt-2.5 text-xs leading-relaxed text-dim">{status.live.reason}</p>}

            {mode === "live" ? (
              <form
                className="mt-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (goal.trim() && !agent.running) void agent.startLive(goal.trim());
                }}
              >
                <label htmlFor="goal" className="label">
                  Goal
                </label>
                <textarea
                  id="goal"
                  className="field mt-1.5 min-h-24 text-sm"
                  value={goal}
                  maxLength={MAX_GOAL_LENGTH}
                  onChange={(event) => setGoal(event.target.value)}
                  placeholder="A fact to find on one of the allowed sites."
                />
                <div className="mt-2 flex gap-2">
                  <button type="submit" className="btn btn-primary flex-1" disabled={agent.running || !goal.trim()}>
                    {agent.running ? "Running" : "Run agent"}
                  </button>
                  {agent.running && (
                    <button type="button" className="btn" onClick={agent.stop}>
                      Stop
                    </button>
                  )}
                </div>
                <p className="label mt-4">Examples</p>
                <ul className="mt-1.5 space-y-1.5">
                  {EXAMPLES.map((example) => (
                    <li key={example}>
                      <button type="button" className="w-full rounded-lg border border-line px-3 py-2 text-left text-[13px] text-dim hover:text-bone" onClick={() => setGoal(example)}>
                        {example}
                      </button>
                    </li>
                  ))}
                </ul>
              </form>
            ) : (
              <div className="mt-4">
                <p className="label">Recorded runs</p>
                {recordings.length === 0 && <p className="mt-2 text-sm text-dim">Loading recordings</p>}
                <ul className="mt-1.5 space-y-1.5">
                  {recordings.map((r) => (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => void agent.loadRecording(r.id)}
                        aria-pressed={run.recordingId === r.id}
                        className={`w-full rounded-lg border px-3 py-2 text-left ${run.recordingId === r.id ? "border-acid/70 bg-ink-2" : "border-line hover:border-bone/30"}`}
                      >
                        <span className="block text-[13px] leading-snug">{r.goal}</span>
                        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span className={`chip ${OUTCOME_CLASS[r.status]}`}>{OUTCOME_LABEL[r.status]}</span>
                          <span className="font-mono text-[11px] text-dim">
                            {r.steps} step{r.steps === 1 ? "" : "s"}
                            {r.blocked ? ` · ${r.blocked} blocked` : ""}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs leading-relaxed text-dim">
                  These are unedited recordings of real runs against the live sites, made with <code className="font-mono">npm run record</code>.
                </p>
              </div>
            )}
          </section>

          <section className="panel p-4" aria-label="Safety">
            <h2 className="label">Safety limits</h2>
            <dl className="mt-2 space-y-2 text-[13px] leading-relaxed">
              <div>
                <dt className="text-dim">Allowed sites</dt>
                <dd className="font-mono text-xs leading-5">{(run.meta?.allowlist ?? status?.allowlist ?? []).join(", ")}</dd>
              </div>
              <div>
                <dt className="text-dim">Step cap</dt>
                <dd>
                  {run.meta?.stepCap ?? status?.limits.stepCap ?? 12} steps, {Math.round((run.meta?.maxRunMs ?? status?.limits.maxRunMs ?? 90000) / 1000)} seconds
                </dd>
              </div>
              <div>
                <dt className="text-dim">Never</dt>
                <dd>Sign up, log in, buy, subscribe, download, or type anything but a search query.</dd>
              </div>
              {policy && (
                <div>
                  <dt className="text-dim">Policy</dt>
                  <dd>{policy.label}</dd>
                </div>
              )}
            </dl>
          </section>
        </div>

        <div className="min-w-0 space-y-5">
          {agent.error && (
            <div className="panel border-fail/50 p-4 text-sm text-fail" role="alert">
              {agent.error}
            </div>
          )}

          {run.meta && (
            <div className="panel flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
              <span className="label">Goal</span>
              <span className="min-w-0 flex-1 text-sm" data-testid="goal">
                {run.meta.goal}
              </span>
              <span className="font-mono text-xs text-dim" data-testid="run-status" data-status={agent.running ? "running" : agent.finished ? run.outcome?.status : agent.playing ? "playing" : "paused"}>
                {run.source === "replay" ? `recorded ${run.recordedAt?.slice(0, 10) ?? ""}` : agent.running ? "live" : "live run"}
              </span>
            </div>
          )}

          <Viewport step={step} placeholder={placeholder} busy={agent.running || agent.playing} />

          {run.source === "replay" && hasRun && run.steps.length > 0 && (
            <div className="panel flex flex-wrap items-center gap-3 px-4 py-3" aria-label="Replay controls">
              <button type="button" className="btn btn-primary min-w-20 py-1.5" onClick={agent.togglePlay}>
                {agent.playing ? "Pause" : revealed >= run.steps.length ? "Replay" : "Play"}
              </button>
              <button type="button" className="btn py-1.5" onClick={() => agent.seek(cursor - 1)} disabled={cursor <= 0} aria-label="Previous step">
                Back
              </button>
              <button type="button" className="btn py-1.5" onClick={() => agent.seek(cursor + 1)} disabled={cursor >= run.steps.length - 1} aria-label="Next step">
                Next
              </button>
              <input
                type="range"
                min={0}
                max={run.steps.length - 1}
                value={Math.min(cursor, run.steps.length - 1)}
                onChange={(event) => agent.seek(Number(event.target.value))}
                className="min-w-24 flex-1 accent-[#ccff33]"
                aria-label="Step"
              />
              <span className="font-mono text-xs tabular-nums text-dim">
                step {Math.min(cursor + 1, run.steps.length)} of {run.steps.length}
              </span>
            </div>
          )}

          {agent.finished && run.outcome && <OutcomeCard outcome={run.outcome} meta={run.meta} blocked={blocked} />}

          <div className="grid gap-5 xl:grid-cols-[1fr_17rem]">
            <section className="panel min-w-0 p-4" aria-label="Step timeline">
              <h2 className="label mb-3">Steps</h2>
              <StepTimeline steps={shown} cursor={Math.min(cursor, shown.length - 1)} onSelect={agent.select} pending={agent.running && !run.outcome} />
            </section>
            <section className="panel min-w-0 self-start p-4" aria-label="Pages visited">
              <h2 className="label mb-3">Pages visited</h2>
              <PagesVisited steps={shown} />
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
