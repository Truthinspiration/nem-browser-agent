/* eslint-disable @next/next/no-img-element */
"use client";

import type { Step } from "@/lib/agent/types";
import { shownUrl, stepTone } from "./describe";

const BOX_CLASS = { ok: "border-acid", done: "border-info", blocked: "border-fail", failed: "border-warn" } as const;
const BOX_TAG = { ok: "bg-acid text-ink", done: "bg-info text-ink", blocked: "bg-fail text-ink", failed: "bg-warn text-ink" } as const;
const BOX_TEXT = { ok: "acting here", done: "evidence", blocked: "blocked", failed: "failed" } as const;

interface Props {
  step: Step | null;
  /** Shown when there is no step: before a run, while launching, or for a refused goal. */
  placeholder: string;
  busy: boolean;
}

/** A browser frame: address bar, the step's screenshot, and a box on the element acted on. */
export function Viewport({ step, placeholder, busy }: Props) {
  const tone = step ? stepTone(step) : "ok";
  const url = step ? shownUrl(step) : "";
  const secure = url.startsWith("https://");
  return (
    <div className="overflow-hidden rounded-[10px] border border-line bg-ink-2">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span className="flex gap-1.5" aria-hidden>
          <span className="h-2.5 w-2.5 rounded-full bg-line" />
          <span className="h-2.5 w-2.5 rounded-full bg-line" />
          <span className="h-2.5 w-2.5 rounded-full bg-line" />
        </span>
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-line bg-ink px-2.5 py-1 font-mono text-xs" aria-label="Address">
          {url && <span className={secure ? "text-acid" : "text-dim"}>{secure ? "https" : "page"}</span>}
          <span className="truncate text-bone/85">{url ? url.replace(/^https?:\/\//, "") : "about:blank"}</span>
        </div>
        {busy && <span className="chip border-info/50 text-info">working</span>}
      </div>
      <div className="relative aspect-[16/10] w-full bg-ink">
        {step?.screenshot ? (
          <>
            <img src={step.screenshot} alt={`Browser at step ${step.index}: ${step.title || url}`} className="absolute inset-0 h-full w-full object-cover object-top" />
            {step.box && (
              <div
                className={`pointer-events-none absolute rounded-sm border-2 ${BOX_CLASS[tone]}`}
                style={{
                  left: `${(step.box.x / step.viewport.width) * 100}%`,
                  top: `${(step.box.y / step.viewport.height) * 100}%`,
                  width: `${(step.box.width / step.viewport.width) * 100}%`,
                  height: `${(step.box.height / step.viewport.height) * 100}%`,
                }}
              >
                <span className={`absolute -top-5 left-[-2px] whitespace-nowrap rounded-sm px-1.5 font-mono text-[10px] leading-[18px] ${BOX_TAG[tone]}`}>{BOX_TEXT[tone]}</span>
              </div>
            )}
          </>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-dim">{step ? "No screenshot was captured for this step." : placeholder}</div>
        )}
      </div>
    </div>
  );
}
