// layout.tsx — the application shell: font loading + navigation.
//
// LEARNING NOTES:
// * next/font downloads Public Sans AT BUILD TIME and self-hosts it — no
//   runtime request to Google, which matters for an eventually VPN-only
//   console. The `variable` option exposes it as a CSS custom property that
//   globals.css picks up in the font stack.
// * This file is a SERVER component (no "use client"): it renders once per
//   request on the server and ships no JavaScript. The only interactive
//   piece is <Nav />, which opts into the client bundle by itself.

import type { Metadata } from "next";
import { Public_Sans } from "next/font/google";
import { cookies } from "next/headers";
import Link from "next/link";
import Nav from "./Nav";
import PracticeSwitcher from "./PracticeSwitcher";
import { fetchPractices, PRACTICE_COOKIE, type Practice } from "@/lib/api";
import "./globals.css";

const publicSans = Public_Sans({
  subsets: ["latin"],
  variable: "--font-public-sans",
});

export const metadata: Metadata = {
  title: "Footbridge Technical Practice Operations",
  description:
    "Footbridge's technical practice operations console for managing practitioners and the practice overall.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The layout is a server component, so it can load the practice list once
  // per request and hand it to the client switcher as plain props. If the API
  // is down we still render the shell — the pages explain the failure.
  let practices: Practice[] = [];
  try {
    practices = await fetchPractices();
  } catch {
    practices = [];
  }
  const current = (await cookies()).get(PRACTICE_COOKIE)?.value ?? null;

  return (
    <html lang="en" className={publicSans.variable}>
      <body>
        <div className="wrap">
          <header className="nav">
            {/* The wordmark is the standard "home" affordance. A plain <a>
                would work, but Link keeps it a client-side transition like
                every other nav item. */}
            <Link href="/" className="wordmark">
              Footbridge Tech Practice Ops
            </Link>
            <Nav />
            <PracticeSwitcher practices={practices} current={current} />
          </header>
          <main className="main">{children}</main>
        </div>
      </body>
    </html>
  );
}
