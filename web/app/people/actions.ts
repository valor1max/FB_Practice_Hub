// ============================================================================
// web/app/people/actions.ts — server actions for the People module.
// ============================================================================
"use server";
// ^ The mirror image of "use client". Everything in this file runs ONLY on
//   the server, never in the browser — even though client components call
//   these functions as if they were local.
//
//   What Next.js actually does: it replaces the function in the browser
//   bundle with a stub that POSTs the arguments to a generated endpoint,
//   runs the real body server-side, and returns the result. You get RPC
//   ergonomics without writing an API route to proxy your API.
//
//   WHY THIS MATTERS HERE (the security point):
//   The browser must never hold the credentials that talk to the Rust API.
//   Today that's the DEV_USER/DEV_ROLES headers; tomorrow it's a Keycloak
//   token or a service credential. Because this file is server-only, those
//   values stay on the server no matter how the app grows — the frontend
//   equivalent of keeping clearance data behind a database role.

// Shape of what the form sends. Defined here (not imported from the client
// file) so the server owns its own contract and can validate it.
import { devHeaders } from "@/lib/api";

export interface NewPerson {
  full_name: string;
  email: string;
  title: string;
  seniority: string;
}

// A DISCRIMINATED UNION as the return type. The `ok` field is the
// "discriminant": checking `if (result.ok)` lets TypeScript prove which
// variant it has, so `result.error` is only reachable on the failure branch.
// This is the TypeScript cousin of the Rust `Result<T, E>` you're returning
// from every handler in the API — same idea, same benefit: the caller cannot
// forget to handle failure, because the type won't let them.
export type ActionResult = { ok: true } | { ok: false; error: string };

export async function createPerson(input: NewPerson): Promise<ActionResult> {
  // Read config server-side. `??` is the nullish-coalescing operator: use the
  // left value unless it's null/undefined (unlike `||`, it does not treat ""
  // or 0 as missing — the right default for config).
  const base = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

  try {
    const res = await fetch(`${base}/api/people`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // Identity + practice come from one shared builder (lib/api.ts) so a
        // server action and a page can never disagree about who is calling
        // or for which practice. Creating a person is Lead-gated, so
        // DEV_ROLES must include "lead" or the API correctly returns 401.
        ...(await devHeaders()),
      },
      // The body must be a STRING; JSON.stringify serializes the object.
      // Field names here match the Rust `CreatePerson` struct exactly —
      // serde deserializes by name, so a typo means a 422, not a crash.
      body: JSON.stringify(input),
    });

    if (!res.ok) {
      // error.rs guarantees every failure is { "error": "..." }, so we can
      // rely on that shape. `.catch()` guards the rare case of a non-JSON
      // failure (a proxy error page, a connection cut mid-response) — without
      // it, res.json() would throw and mask the real status.
      const body = await res.json().catch(() => ({}));
      // Pass the API's own words through to the user. The backend already
      // wrote good messages ("a person with that email already exists");
      // rewriting them here would just make the two drift apart.
      return { ok: false, error: body.error ?? `Request failed (${res.status})` };
    }

    return { ok: true };
  } catch (e) {
    // fetch() only throws for NETWORK failures — a 404 or 500 is a resolved
    // promise with res.ok === false, handled above. So reaching here almost
    // always means the API process isn't running. Say exactly that, and say
    // what to do about it.
    return {
      ok: false,
      error:
        e instanceof Error && e.message.includes("fetch")
          ? "Can't reach the API. Is it running on port 8080?"
          : e instanceof Error
            ? e.message
            : String(e),
    };
  }
}
