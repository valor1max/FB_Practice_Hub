// ============================================================================
// web/app/AttentionQueue.tsx — Today's ranked "needs attention" list.
// ============================================================================
"use client";
// The page (a server component) fetches the items; this island only handles
// which ones are expanded. Collapsed, each item is two lines (what, and the
// fact that makes it urgent), so the queue fits in about a third of the
// screen and scrolls inside itself. Clicking an item expands it in place to
// show its supporting facts, the recommended next step, and a link to the
// page where it gets fixed.
//
// Each row's header is a real <button> with aria-expanded, so it works from
// the keyboard (Tab, then Enter or Space) and screen readers announce the
// state. Several items can be open at once, for comparing.

import Link from "next/link";
import { useState } from "react";
import type { AttentionItem } from "@/lib/api";

export default function AttentionQueue({ items }: { items: AttentionItem[] }) {
  const [open, setOpen] = useState<Set<number>>(() => new Set());

  const toggle = (i: number) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  return (
    <div className={`queue queue-scroll${open.size ? " has-open" : ""}`}>
      {items.map((item, i) => {
        const isOpen = open.has(i);
        const panelId = `attention-${i}`;
        return (
          <div key={i} className={`queue-item ${item.severity}${isOpen ? " open" : ""}`}>
            <div className="bar" aria-hidden="true" />
            <div className="queue-body">
              <button
                type="button"
                className="queue-toggle"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => toggle(i)}
              >
                <span className="queue-text">
                  {/* The severity ALSO appears in text ("expired", "depends
                      on one person"): color is never the only carrier. */}
                  <span className="queue-title">{item.title}</span>
                  <span className="queue-detail">{item.detail}</span>
                </span>
                <span className="queue-chevron" aria-hidden="true" />
              </button>
              {isOpen && (
                <div id={panelId} className="queue-more">
                  {/* `?.`: an API binary built before these fields existed
                      sends only title and detail; degrade, don't crash. */}
                  {item.facts?.length > 0 && (
                    <dl className="queue-facts">
                      {item.facts.map((f) => (
                        <div key={f.label}>
                          <dt>{f.label}</dt>
                          <dd>{f.value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {item.action && <p className="queue-action"><strong>Next step:</strong> {item.action}</p>}
                  {item.link && <Link href={item.link.href} className="btn small">{item.link.label}</Link>}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
