// ============================================================================
// web/app/ThemeToggle.tsx — switch between light and dark.
// ============================================================================
"use client";
// HOW THE THEME IS DECIDED (see the top of globals.css):
//   * no cookie      -> follow the OS setting (prefers-color-scheme)
//   * cookie "light" -> light, whatever the OS says
//   * cookie "dark"  -> dark,  whatever the OS says
// layout.tsx reads the cookie on the server and puts data-theme on <html>,
// so a pinned theme is already right in the first paint.
//
// WHY NO REACT STATE: the label is chosen by CSS from data-theme / the OS
// setting. The server can't know the OS setting, so rendering the label from
// state would either flash or mismatch on hydration. The click handler reads
// the live document instead.
//
// WHY A PLAIN COOKIE (not httpOnly, unlike the practice cookie): it's a
// display preference with no security meaning, and writing it here avoids a
// server round trip on every click.

import { THEME_COOKIE } from "@/lib/theme";

export default function ThemeToggle() {
  function toggle() {
    const root = document.documentElement;
    const isDark = root.dataset.theme
      ? root.dataset.theme === "dark"
      : window.matchMedia("(prefers-color-scheme: dark)").matches;
    const next = isDark ? "light" : "dark";
    root.dataset.theme = next;
    // One year; SameSite=Lax is the browser default, stated for clarity.
    document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=31536000; SameSite=Lax`;
  }

  return (
    <button type="button" className="theme-toggle" onClick={toggle}>
      {/* Each label names what the click will do. */}
      <span className="to-dark">☾ Dark mode</span>
      <span className="to-light">☀ Light mode</span>
    </button>
  );
}
