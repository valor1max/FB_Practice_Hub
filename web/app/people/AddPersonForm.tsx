// ============================================================================
// web/app/people/AddPersonForm.tsx — the interactive island.
// ============================================================================
"use client";
// ^ THE MOST IMPORTANT LINE IN THE FILE. This directive marks the boundary
//   between server and client. Without it, React runs this on the server,
//   where useState and onClick don't exist, and the build fails with
//   "useState only works in a Client Component". With it, this file (and
//   anything it imports) is bundled and shipped to the browser.
//
//   Corollary — the security rule: NEVER read a secret in a "use client"
//   file. process.env.DEV_USER here would be compiled into the JavaScript
//   the browser downloads. That's why the write below goes through a server
//   action (actions.ts) instead of calling the API directly from the browser.

// useState is React's memory. A client component re-runs its function body
// on every render; plain local variables would reset each time. useState
// values survive across renders, and changing one TRIGGERS a re-render.
import { useState } from "react";
// useRouter gives programmatic control over navigation and caching.
import { useRouter } from "next/navigation";
import { createPerson } from "./actions";

export default function AddPersonForm() {
  // ---- STATE -------------------------------------------------------------
  // Each useState call returns a pair: [currentValue, setterFunction].
  // Array destructuring names them. The argument is the INITIAL value, used
  // only on first render.
  //
  // `open` controls whether the form is expanded. Starting collapsed keeps
  // the page's focus on the roster — the form appears when wanted.
  const [open, setOpen] = useState(false);

  // One state object for all fields rather than five separate useStates.
  // Fewer setters, and resetting the form after success is a single call.
  // The generic <{...}> annotates the shape so TypeScript catches typos
  // like `form.fullname` (lowercase n) at compile time.
  const [form, setForm] = useState<{
    full_name: string;
    email: string;
    title: string;
    seniority: string;
  }>({ full_name: "", email: "", title: "", seniority: "developer" });

  // `error` holds the message from a failed submit — null means "no error".
  const [error, setError] = useState<string | null>(null);
  // `saving` disables the button during the request. Without it, an
  // impatient double-click sends two POSTs and creates a duplicate.
  const [saving, setSaving] = useState(false);

  const router = useRouter();

  // ---- HELPERS -----------------------------------------------------------
  // One change handler for every input. `field` names which key to update;
  // `keyof typeof form` is a TypeScript type meaning "one of the four literal
  // keys of the form object" — passing "titel" is a compile error, not a
  // silent runtime no-op.
  function update(field: keyof typeof form, value: string) {
    // The spread `...f` copies the existing object, then `[field]: value`
    // overrides one key. This creates a NEW object, which is essential:
    // React compares by reference to decide whether to re-render, so
    // mutating the old object (form[field] = value) would change nothing
    // on screen. Immutability isn't style here — it's how React detects work.
    setForm((f) => ({ ...f, [field]: value }));
  }

  // ---- SUBMIT ------------------------------------------------------------
  // `async` because we await the server action. React event handlers are
  // allowed to be async.
  async function handleSubmit(e: React.FormEvent) {
    // A <form> submit natively reloads the page — the browser's default
    // since 1995. preventDefault() stops that so React can handle it.
    e.preventDefault();
    setError(null);   // clear any previous error before trying again
    setSaving(true);  // disable the button

    try {
      // Call the SERVER ACTION. This looks like a local function call, but
      // Next.js turns it into an RPC: the browser posts the arguments to the
      // server, the function body runs there, the return value comes back.
      // That's why the API credentials in actions.ts never reach the browser.
      const result = await createPerson(form);

      // The action returns a discriminated union: either { ok: true } or
      // { ok: false, error }. Checking `result.ok` lets TypeScript narrow
      // the type — inside this branch it KNOWS `result.error` exists.
      if (!result.ok) {
        // The API's real message surfaces here: "a person with that email
        // already exists" (422) or "requires role Lead" (401). Showing the
        // actual reason is the difference between a usable form and a
        // mysterious one.
        setError(result.error);
        return; // early return: skip the success path
      }

      // Success: empty the fields so the next entry starts clean.
      setForm({ full_name: "", email: "", title: "", seniority: "developer" });
      setOpen(false);

      // refresh() re-runs the SERVER component (page.tsx), re-fetches the
      // roster, and patches the new row into the page — without a full
      // reload and without losing any other client state. This is the piece
      // that makes the server/client split feel seamless.
      router.refresh();
    } finally {
      // `finally` runs whether we returned, threw, or succeeded — so the
      // button can never get stuck in a disabled state.
      setSaving(false);
    }
  }

  // ---- RENDER ------------------------------------------------------------
  // Collapsed state: just the trigger button.
  if (!open) {
    return (
      <button className="btn" onClick={() => setOpen(true)}>
        Add a person
      </button>
    );
  }

  return (
    // onSubmit (not onClick on the button) means the Enter key submits too —
    // free keyboard support that hand-rolled click handlers lose.
    <form className="panel" onSubmit={handleSubmit}>
      {/* Every input is CONTROLLED: `value` comes from state, `onChange`
          writes back to state. React is the single source of truth for what's
          in the box. The alternative (uncontrolled) lets the DOM hold the
          value and is harder to validate or reset. */}
      <div className="field">
        {/* htmlFor ties the label to the input's id: clicking the label
            focuses the field, and screen readers announce them together.
            It's `htmlFor` rather than `for` because `for` is a reserved
            JavaScript keyword. */}
        <label htmlFor="full_name">Name</label>
        <input
          id="full_name"
          value={form.full_name}
          onChange={(e) => update("full_name", e.target.value)}
          // `required` and `type="email"` give browser-native validation
          // before any request is sent. This does NOT replace the API's
          // validation — a curl request bypasses the browser entirely. Client
          // validation is for speed and kindness; server validation is for
          // correctness. You need both, and you already have the server half.
          required
          autoFocus
        />
      </div>

      <div className="field">
        <label htmlFor="email">Email</label>
        <input
          id="email"
          type="email"
          value={form.email}
          onChange={(e) => update("email", e.target.value)}
          required
        />
      </div>

      <div className="field">
        <label htmlFor="title">Title</label>
        <input
          id="title"
          value={form.title}
          onChange={(e) => update("title", e.target.value)}
          placeholder="Optional"
        />
      </div>

      <div className="field">
        <label htmlFor="seniority">Seniority</label>
        {/* These options must match the CHECK constraint in migration 0001
            exactly. If they drift, Postgres rejects the insert and the user
            sees a confusing 500. A future refactor worth doing: expose the
            list from the API so there's one source of truth — the same
            instinct that put triage logic in dashboard.rs. */}
        <select
          id="seniority"
          value={form.seniority}
          onChange={(e) => update("seniority", e.target.value)}
        >
          <option value="junior">Junior</option>
          <option value="developer">Developer</option>
          <option value="senior">Senior</option>
          <option value="lead">Lead</option>
          <option value="architect">Architect</option>
          <option value="principal">Principal</option>
        </select>
      </div>

      {/* The error message renders inside the form, next to the controls that
          caused it — not as a toast that vanishes before it's read. */}
      {error && <p className="field-error">{error}</p>}

      <div className="actions">
        {/* The button's label states what will happen, and changes to reflect
            what IS happening. "Save changes", never "Submit". */}
        <button className="btn" type="submit" disabled={saving}>
          {saving ? "Adding…" : "Add to roster"}
        </button>
        {/* type="button" is REQUIRED here: inside a <form>, a button defaults
            to type="submit", so without this, Cancel would submit the form.
            A classic bug worth knowing once and never hitting again. */}
        <button
          className="btn quiet"
          type="button"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
