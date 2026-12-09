import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";

/**
 * App shell: left rail navigation + single content column. Desktop-first —
 * the rail collapses below ~900px into a compact strip.
 */

const NAV = [
  { to: "/", label: "Overview", end: true },
  { to: "/deliveries", label: "Deliveries" },
  { to: "/findings", label: "Findings" },
  { to: "/reports", label: "Reports" },
  { to: "/settings", label: "Settings" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const prev = useRef(pathname);
  const [announcement, setAnnouncement] = useState("");
  // Route change: the shell stays mounted, so move focus to the page heading
  // (or main) and announce the new page through a polite live region.
  useEffect(() => {
    // Initial load (and StrictMode re-run) keeps focus at the document start so the skip link stays first.
    if (prev.current === pathname) return;
    prev.current = pathname;
    const heading = mainRef.current?.querySelector<HTMLElement>("h1");
    const target = heading ?? mainRef.current;
    const name = heading?.textContent?.trim() || "Page";
    document.title = `${name} - CAST`;
    target?.focus({ preventScroll: false });
    setAnnouncement(`${name} page loaded`);
  }, [pathname]);
  return (
    <div className="flex min-h-screen">
      <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-accent focus:text-accent-ink focus:px-3 focus:py-2 focus:text-sm">
        Skip to content
      </a>
      <nav
        aria-label="Primary"
        className="fixed bottom-0 left-0 top-0 z-40 flex w-[13.5rem] flex-col border-r border-line bg-ground max-[900px]:w-full max-[900px]:border-r-0 max-[900px]:border-t max-[900px]:bottom-auto max-[900px]:h-auto"
      >
        <div className="px-5 pb-2 pt-6 max-[900px]:pt-4">
          <p className="text-xl font-800 tracking-[-0.02em] text-ink">CAST</p>
          <p className="mt-0.5 text-xs font-430 tracking-[0.02em] text-ink-3">
            Shape the handoff
          </p>
        </div>
        <ul className="mt-4 flex flex-1 flex-col gap-0.5 px-3 max-[900px]:flex-row max-[900px]:items-center max-[900px]:gap-1">
          {NAV.map((item) => (
            <li key={item.to} className="max-[900px]:flex-1">
              <NavLink
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex items-center rounded-[3px] px-3 py-2 text-sm font-530 tracking-[0.01em] transition-colors duration-150 max-[900px]:justify-center max-[900px]:px-2 ${
                    isActive
                      ? "bg-surface-2 text-ink"
                      : "text-ink-2 hover:bg-surface hover:text-ink"
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      aria-hidden="true"
                      className={`mr-3 inline-block h-[1.1rem] w-[2px] rounded-full max-[900px]:hidden ${
                        isActive ? "bg-accent" : "bg-transparent"
                      }`}
                    />
                    {item.label}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
        <p className="px-5 pb-5 pt-2 text-2xs font-400 tracking-[0.06em] text-ink-3 max-[900px]:hidden">
          Local · no account · nothing leaves this machine
        </p>
      </nav>
      <main
        id="content"
        ref={mainRef}
        tabIndex={-1}
        className="ml-[13.5rem] min-h-screen outline-none w-[calc(100%-13.5rem)] px-10 py-8 max-[900px]:ml-0 max-[900px]:w-full max-[900px]:px-4 max-[900px]:pt-24"
      >
        {children}
      </main>
      <div className="sr-only" role="status" aria-live="polite" data-testid="route-announcer">
        {announcement}
      </div>
    </div>
  );
}

export function PageHeader({
  title,
  intro,
  actions,
}: {
  title: string;
  intro?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-7 flex items-start justify-between gap-6">
      <div>
        <h1 tabIndex={-1} className="text-2xl font-700 tracking-[-0.01em] text-ink outline-none">{title}</h1>
        {intro ? (
          <p className="mt-1.5 max-w-[68ch] text-sm leading-relaxed text-ink-2">{intro}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}
