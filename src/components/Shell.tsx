const REPO = "https://github.com/Truthinspiration/nem-browser-agent";

export function TopBar() {
  return (
    <header className="border-b border-line">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
        <a href="#top" className="font-mono text-sm tracking-tight">
          <span className="text-dim">nem/</span>browser-agent
        </a>
        <nav className="flex items-center gap-5 text-sm text-dim" aria-label="Site">
          <a href="#how-it-works" className="hover:text-bone">
            How it works
          </a>
          <a href={REPO} className="hover:text-bone" target="_blank" rel="noreferrer">
            GitHub
          </a>
        </nav>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="mt-16 border-t border-line">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-sm text-dim sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <span>Built by Nem with Claude</span>
        <span className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-xs">
          <a className="hover:text-bone" href="https://github.com/Truthinspiration/nem-langgraph-pipeline" target="_blank" rel="noreferrer">
            nem/langgraph-pipeline
          </a>
          <a className="hover:text-bone" href="https://github.com/Truthinspiration/nem-rag" target="_blank" rel="noreferrer">
            nem/rag
          </a>
        </span>
      </div>
    </footer>
  );
}
