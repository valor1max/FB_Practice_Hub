// ============================================================================
// web/app/Nav.tsx — the navigation island: two direct links and three
// grouped "mega menu" panels.
// ============================================================================
"use client";
// ^ Required: usePathname reads the browser's current URL, and the panels
//   open and close, so this runs client-side. Keeping it in its own small
//   file means ONLY the nav ships JavaScript — layout.tsx stays a server
//   component.
//
// HOW IT BEHAVES
//   * A group button opens its panel on click (and on hover, for a mouse).
//     The panel lists the group's modules, each with one line on what it's
//     for, so the menu teaches the system as well as navigating it.
//   * Esc closes it and puts focus back on the button; clicking anywhere
//     else, or following a link, closes it too.
//   * The group holding the current page is highlighted, so "you are here"
//     survives the modules being one level down.
// A panel's links exist only while it is open; the button carries
// aria-expanded / aria-controls so screen readers announce the state.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

type Item = { label: string; href: string; blurb: string };
type Group = { label: string; items: Item[] };

// Nav is data, not markup: adding a module is one line in its group.
const direct: Item[] = [
  { label: "Today", href: "/", blurb: "" },
  { label: "My page", href: "/me", blurb: "" },
];

const groups: Group[] = [
  {
    label: "Personnel Management",
    items: [
      { label: "People", href: "/people", blurb: "The roster: who's here, their role and seniority." },
      { label: "Credentials", href: "/credentials", blurb: "Certifications, proof on file, and clearances." },
      { label: "Recognition", href: "/recognition", blurb: "What the practice noticed, and who hasn't been seen." },
      { label: "Culture", href: "/culture", blurb: "Tech talks, study groups and office hours." },
      { label: "Voice", href: "/voice", blurb: "Ideas raised, what came back, and open gigs." },
    ],
  },
  {
    label: "Skilling",
    items: [
      { label: "Growth", href: "/growth", blurb: "Skill depth, single points of failure, what to learn next." },
      { label: "Learn", href: "/learn", blurb: "The PracticeOps engineering course and study guide." },
      { label: "Challenge", href: "/challenge", blurb: "Build challenge standings and the accelerators they produced." },
      { label: "Knowledge", href: "/knowledge", blurb: "The library, review gates, coaching and documents." },
    ],
  },
  {
    label: "Project Administration",
    items: [
      { label: "Pipeline", href: "/pipeline", blurb: "Pursuits in flight, rebids coming up, positioning." },
      { label: "Capacity", href: "/capacity", blurb: "Who has room, where coverage breaks, waiting work." },
      { label: "Reports", href: "/reports", blurb: "Build, save and export reports from practice data." },
      { label: "Dashboards", href: "/dashboards", blurb: "Saved reports side by side, with one filter bar." },
    ],
  },
];

// "/" needs an EXACT match, or Today would light up on every page since every
// path starts with a slash. Everything else matches its subtree, so detail
// routes (/learn/<lesson>) keep their module highlighted.
const isCurrent = (href: string, pathname: string) =>
  href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

/** Mouse users get hover-to-open; touch and keyboard users click. */
const canHover = () => typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches;

export default function Nav() {
  const pathname = usePathname();
  const [open, setOpen] = useState<number | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Whether the open panel was opened by HOVER. A mouse click lands right
  // after the hover that opened the panel; without this, the click would
  // toggle it straight back shut. A click on a hover-opened panel pins it.
  const byHover = useRef(false);
  const baseId = useId();

  // Following a link closes the menu. Comparing during render (not in an
  // effect) is React's pattern for "reset state when a prop changes".
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setOpen(null);
  }

  // While a panel is open: Esc closes it (focus back to its button), and a
  // click outside the nav closes it.
  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        buttons.current[open]?.focus();
        setOpen(null);
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (!navRef.current?.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  // Hover: open at once, close after a short grace period so moving the
  // mouse from the button down into the panel doesn't flicker it shut.
  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const hoverOpen = (i: number) => {
    if (!canHover()) return;
    cancelClose();
    if (open !== i) byHover.current = true;
    setOpen(i);
  };
  const hoverClose = () => {
    if (!canHover()) return;
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(null), 180);
  };
  useEffect(() => cancelClose, []);

  return (
    <nav aria-label="Modules" ref={navRef} className="mega" onMouseLeave={hoverClose} onMouseEnter={cancelClose}>
      {direct.map((item) => {
        const current = isCurrent(item.href, pathname);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`nav-top${current ? " current" : ""}`}
            aria-current={current ? "page" : undefined}
            onMouseEnter={() => canHover() && setOpen(null)}
          >
            {item.label}
          </Link>
        );
      })}

      {groups.map((g, i) => {
        const panelId = `${baseId}-panel-${i}`;
        const holdsCurrent = g.items.some((it) => isCurrent(it.href, pathname));
        const isOpen = open === i;
        return (
          <div key={g.label} className="mega-group" onMouseEnter={() => hoverOpen(i)}>
            <button
              type="button"
              ref={(el) => { buttons.current[i] = el; }}
              className={`nav-top mega-trigger${holdsCurrent ? " current" : ""}${isOpen ? " open" : ""}`}
              aria-expanded={isOpen}
              aria-controls={panelId}
              onClick={() => {
                const close = isOpen && !byHover.current;
                byHover.current = false;
                setOpen(close ? null : i);
              }}
            >
              {g.label}
              <span className="mega-caret" aria-hidden="true" />
            </button>
            {isOpen && (
              <div id={panelId} className="mega-panel" role="group" aria-label={g.label}>
                <div className="mega-title">{g.label}</div>
                <ul className="mega-list">
                  {g.items.map((it) => {
                    const current = isCurrent(it.href, pathname);
                    return (
                      <li key={it.href}>
                        <Link
                          href={it.href}
                          className={`mega-item${current ? " current" : ""}`}
                          aria-current={current ? "page" : undefined}
                          onClick={() => setOpen(null)}
                        >
                          <span className="mega-label">{it.label}</span>
                          <span className="mega-blurb">{it.blurb}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
