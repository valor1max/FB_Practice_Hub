"use client";
// ============================================================================
// Quiz — one self-check question, and the per-lesson score on the index.
// ============================================================================
// Answers live in localStorage: they're personal study state, not business
// data, so they never touch the API or the database.
//
// WHY useSyncExternalStore and not useState + useEffect: localStorage doesn't
// exist during server rendering. useSyncExternalStore takes a separate server
// snapshot (null: "not answered"), so the first paint matches the server HTML
// and React then switches to the browser's value with no hydration mismatch
// and no effect that sets state.

import { useSyncExternalStore } from "react";
import type { QuizQuestion } from "@/lib/learn";

const PREFIX = "learn:quiz:";
const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb); // other tabs
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}
const notify = () => listeners.forEach((l) => l());

function useStored(key: string): string | null {
  return useSyncExternalStore(subscribe, () => localStorage.getItem(key), () => null);
}

const LETTERS = "ABCDEFGH";

export default function Quiz({ id, n, quiz }: { id: string; n: number; quiz: QuizQuestion }) {
  const key = `${PREFIX}${id}`;
  const stored = useStored(key);
  const chosen = stored === null ? null : Number(stored);
  const answered = chosen !== null;
  const right = chosen === quiz.answer;

  function choose(i: number) {
    if (answered) return;
    localStorage.setItem(key, String(i));
    notify();
  }
  function retry() {
    localStorage.removeItem(key);
    notify();
  }

  return (
    <div className="quiz" role="group" aria-label={`Question ${n}`}>
      <p className="quiz-q"><span className="quiz-n">{n}</span>{quiz.q}</p>
      <ol className="quiz-options">
        {quiz.options.map((o, i) => {
          const state = !answered ? "" : i === quiz.answer ? "right" : i === chosen ? "wrong" : "dim";
          return (
            <li key={i}>
              <button type="button" className={`quiz-opt ${state}`} onClick={() => choose(i)} disabled={answered} aria-pressed={chosen === i}>
                <span className="quiz-letter">{LETTERS[i]}</span>
                <span>{o}</span>
                {answered && i === quiz.answer && <span className="quiz-mark">correct answer</span>}
                {answered && i === chosen && !right && <span className="quiz-mark">your answer</span>}
              </button>
            </li>
          );
        })}
      </ol>
      {answered && (
        <div className={`quiz-why ${right ? "right" : "wrong"}`} aria-live="polite">
          <strong>{right ? "Correct." : "Not quite."}</strong> {quiz.why}{" "}
          <button type="button" className="link-button" onClick={retry}>Try again</button>
        </div>
      )}
    </div>
  );
}

/** "4 / 6" for a lesson, from the stored answers. Blank until one is answered. */
export function QuizScore({ lessonId, answers }: { lessonId: string; answers: number[] }) {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => {
      let done = 0, right = 0;
      answers.forEach((a, i) => {
        const v = localStorage.getItem(`${PREFIX}${lessonId}-${i + 1}`);
        if (v !== null) { done++; if (Number(v) === a) right++; }
      });
      return done ? `${right} / ${answers.length}${done < answers.length ? ` (${done} answered)` : ""}` : "";
    },
    () => "",
  );
  if (!answers.length) return <span className="muted">—</span>;
  return <span>{snapshot || <span className="muted">not started</span>}</span>;
}
