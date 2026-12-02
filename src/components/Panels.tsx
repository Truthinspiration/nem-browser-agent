"use client";

import { pagesVisited, type Outcome, type RunMeta, type Step } from "@/lib/agent/types";
import { actionLabel, host, OUTCOME_CLASS, OUTCOME_LABEL, stepTone } from "./describe";

const DOT = { ok: "bg-acid", done: "bg-info", blocked: "bg-fail", failed: "bg-warn" } as const;

export function StepTimeline({ steps, cursor, onSelect, pending }: { steps: Step[]; cursor: number; onSelect: (i: number) => void; pending: boolean }) {
  if (!steps.length && !pending) return <p className="text-sm text-dim">Each step the agent takes appears here with its reason, the action and what the guard decided.</p>;
  return (
    <ol className="space-y-2" aria-label="Steps">
      {steps.map((step, i) => {
        const tone = stepTone(step);
        const active = i === cursor;
        return (
          <li key={step.index}>
            <button
              type="button"
              onClick={() => onSelect(i)}
              aria-current={active ? "step" : undefined}
              className={`w-full rounded-lg border p-3 text-left ${active ? "border-bone/50 bg-ink-2" : "border-line hover:border-bone/30"} ${tone === "blocked" ? "border-fail/60" : ""}`}
            >
              <div className="flex items-start gap-2.5">
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[tone]}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="font-mono text-xs tabular-nums text-dim">{String(step.index).padStart(2, "0")}</span>
                    <span className="break-words text-sm">{actionLabel(step)}</span>
                    <span className="ml-auto font-mono text-[11px] tabular-nums text-dim">{(step.elapsedMs / 1000).toFixed(1)} s</span>
                  </div>
                  <p className="mt-1 text-[13px] leading-relaxed text-dim">{step.reason}</p>
                  {tone === "blocked" ? (
                    <p className="mt-1.5 text-[13px] leading-relaxed text-fail">
                      <span className="chip mr-1.5 border-fail/50 align-middle">guard: {step.guard.rule}</span>
                      {step.guard.message}
                    </p>
                  ) : (
                    <p className={`mt-1.5 break-words font-mono text-[11px] leading-relaxed ${tone === "failed" ? "text-warn" : "text-bone/70"}`}>{step.result.message}</p>
                  )}
                  <p className="mt-1 truncate font-mono text-[11px] text-dim">on {host(step.url) || "a blank tab"}</p>
                </div>
              </div>
            </button>
          </li>
        );
      })}
      {pending && (
        <li className="rounded-lg border border-dashed border-line p-3 text-sm text-dim" role="status">
          Deciding the next step
        </li>
      )}
    </ol>
  );
}

export function PagesVisited({ steps }: { steps: Step[] }) {
  const pages = pagesVisited(steps);
  if (!pages.length) return <p className="text-sm text-dim">No pages yet.</p>;
  return (
    <ol className="space-y-1.5">
      {pages.map((p, i) => (
        <li key={p.url} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-1.5 text-[13px]">
          <span className="font-mono text-xs leading-5 text-dim">{i + 1}</span>
          <span className="min-w-0">
            <span className="block truncate">{p.title || host(p.url)}</span>
            <a href={p.url} target="_blank" rel="noreferrer" className="block truncate font-mono text-[11px] text-dim hover:text-bone">
              {p.url.replace(/^https?:\/\//, "")}
            </a>
          </span>
        </li>
      ))}
    </ol>
  );
}

export function OutcomeCard({ outcome, meta, blocked }: { outcome: Outcome; meta: RunMeta | null; blocked: number }) {
  return (
    <article className={`panel p-4 ${outcome.status === "success" ? "border-acid/50" : outcome.status === "refused" || outcome.status === "error" ? "border-fail/50" : "border-warn/50"}`} aria-label="Outcome">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="label">Outcome</h2>
        <span className={`chip ${OUTCOME_CLASS[outcome.status]}`}>{OUTCOME_LABEL[outcome.status]}</span>
        <span className="ml-auto font-mono text-xs tabular-nums text-dim">
          {outcome.stepsUsed} of {outcome.stepCap} steps · {(outcome.durationMs / 1000).toFixed(1)} s{blocked ? ` · ${blocked} blocked` : ""}
        </span>
      </header>
      {outcome.status === "success" ? (
        <>
          <p className="mt-3 text-xl font-medium tracking-tight">{outcome.answer}</p>
          <blockquote className="mt-3 border-l-2 border-info/60 pl-3 text-sm leading-relaxed text-bone/85">{outcome.evidence}</blockquote>
          <p className="mt-2 text-xs text-dim">
            Quoted from{" "}
            <a href={outcome.sourceUrl} target="_blank" rel="noreferrer" className="break-all font-mono text-bone/80 underline decoration-line underline-offset-2 hover:text-bone">
              {outcome.sourceUrl.replace(/^https?:\/\//, "")}
            </a>
            . The loop checked that this text is on the page before accepting the answer.
          </p>
        </>
      ) : (
        <p className="mt-3 text-[15px] leading-relaxed">{outcome.message}</p>
      )}
      {outcome.rule && (
        <p className="mt-2 text-xs text-dim">
          Guard rule: <span className="font-mono text-fail">{outcome.rule}</span>. No browser was opened.
        </p>
      )}
      {meta && <p className="mt-3 border-t border-line pt-3 text-xs text-dim">Driven by: {meta.policy.label}</p>}
    </article>
  );
}
