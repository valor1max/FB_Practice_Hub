// ============================================================================
// web/app/Nav.tsx — the navigation island.
// ============================================================================
"use client";
// ^ Required: usePathname reads the browser's current URL, so this component
//   must run client-side. Keeping it in its own small file means ONLY the nav
//   ships JavaScript — layout.tsx stays a server component. Same
//   server-shell / client-island split as AddPersonForm: opt the smallest
//   possible piece into the client bundle.

import Link from "next/link";
import { usePathname } from "next/navigation";

// Nav is data, not markup — adding a module later is one line here.
// Items without an href render as visibly-planned rather than as dead links
// that 404. An honest nav only offers what works.
const nav: { label: string; href?: string }[] = [
  { label: "Today", href: "/" },
  { label: "My page", href: "/me" },
  { label: "People", href: "/people" },
  { label: "Credentials", href: "/credentials" },
  { label: "Capacity", href: "/capacity" },
  { label: "Recognition", href: "/recognition" },
  { label: "Growth", href: "/growth" },
  { label: "Challenge", href: "/challenge" },
  { label: "Culture", href: "/culture" },
  { label: "Voice", href: "/voice" },
  { label: "Pipeline", href: "/pipeline" },
  { label: "Knowledge", href: "/knowledge" },
  { label: "Reports", href: "/reports" },
  { label: "Learn", href: "/learn" },
];

export default function Nav() {
  // Returns the current path, e.g. "/people". Re-runs on every navigation,
  // so the highlight follows the user with no state of your own to manage.
  const pathname = usePathname();

  return (
    <nav aria-label="Modules">
      {nav.map((item) => {
        if (!item.href) {
          return (
            <span key={item.label} className="soon" title="Not built yet">
              {item.label}
            </span>
          );
        }

        // "/" needs an EXACT match, or Today would light up on every page
        // since every path starts with a slash. Everything else uses
        // startsWith so future detail routes (/people/<id>) keep the parent
        // highlighted.
        const current =
          item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);

        return (
          // next/link, not <a>: an <a> triggers a full page reload (the
          // browser throws away the app and re-downloads it). Link does a
          // client-side transition and prefetches on hover. Keep plain <a>
          // for external links and mailto:.
          <Link
            key={item.href}
            href={item.href}
            className={current ? "current" : undefined}
            // Tells screen readers which item is current. The highlight is
            // visual only — "you are here" is information, not decoration.
            aria-current={current ? "page" : undefined}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
