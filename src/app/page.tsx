import { HowItWorks } from "@/components/HowItWorks";
import { Footer, TopBar } from "@/components/Shell";
import { Workspace } from "@/components/Workspace";

export default function Page() {
  return (
    <div id="top">
      <TopBar />
      <main className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="py-8 sm:py-10">
          <h1 className="text-2xl font-medium tracking-tight sm:text-3xl">A browser agent you can watch, with a guard on every action</h1>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-dim">
            Give it a goal and it navigates real web pages until it can quote the answer. Every step shows the page, the action, the reason and what the safety
            guard decided.
          </p>
        </div>
        <Workspace />
        <div className="mt-16">
          <HowItWorks />
        </div>
      </main>
      <Footer />
    </div>
  );
}
