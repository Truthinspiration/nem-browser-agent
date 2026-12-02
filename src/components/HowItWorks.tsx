import { GUARD_RULES_SUMMARY } from "@/lib/agent/guard";

const LOOP = [
  { name: "Observe", text: "Read the page: address, title, visible text, and a numbered list of the links, buttons and fields on it." },
  { name: "Decide", text: "A policy proposes exactly one action and a one-sentence reason. It cannot touch the browser." },
  { name: "Guard", text: "The action is checked against the safety rules. A blocked action is recorded as a step and the policy is told why." },
  { name: "Act", text: "Playwright performs the approved action in headless Chromium. The address the browser lands on is checked again." },
  { name: "Finish", text: "The run ends when the policy quotes text from the current page that answers the goal, gives up, or hits the step or time cap." },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="scroll-mt-6 space-y-5" aria-labelledby="how-heading">
      <h2 id="how-heading" className="text-xl font-medium tracking-tight">
        How it works
      </h2>
      <ol className="grid gap-3 md:grid-cols-5">
        {LOOP.map((stage, i) => (
          <li key={stage.name} className="panel p-3.5">
            <p className="label">
              <span className="text-acid">{String(i + 1).padStart(2, "0")}</span> {stage.name}
            </p>
            <p className="mt-2 text-[13px] leading-relaxed text-bone/80">{stage.text}</p>
          </li>
        ))}
      </ol>
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="panel p-4">
          <h3 className="label">Two policies, one interface</h3>
          <dl className="mt-3 space-y-3 text-sm leading-relaxed text-bone/80">
            <div>
              <dt className="text-bone">Heuristic policy</dt>
              <dd className="mt-0.5">
                Used when no model key is configured, and the policy behind the bundled recordings. It picks a start site from the goal, uses the site search or follows
                the links whose text best overlaps the goal, and finishes only when a sentence on the page covers the goal&apos;s terms and contains the kind of value
                asked for. It handles fact lookups; when it cannot find something it says so.
              </dd>
            </div>
            <div>
              <dt className="text-bone">Claude policy</dt>
              <dd className="mt-0.5">
                Used for live runs when <code className="font-mono text-xs">ANTHROPIC_API_KEY</code> is set. Claude sees the same observation and returns one
                schema-constrained action per step. Page text is passed as untrusted data, and the same guard checks every action it proposes.
              </dd>
            </div>
            <div>
              <dt className="text-bone">Live and replay</dt>
              <dd className="mt-0.5">
                Live mode streams a real browser session step by step. Replay plays back recordings of real runs, which is what a hosted deploy without a browser
                shows. Both use the same event format.
              </dd>
            </div>
          </dl>
        </div>
        <div className="panel p-4">
          <h3 className="label">The guard</h3>
          <dl className="mt-3 space-y-3 text-sm leading-relaxed">
            {GUARD_RULES_SUMMARY.map((rule) => (
              <div key={rule.title}>
                <dt className="text-bone">{rule.title}</dt>
                <dd className="mt-0.5 text-bone/80">{rule.detail}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
