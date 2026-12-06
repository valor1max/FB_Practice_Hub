// ============================================================================
// web/lib/write.ts — the one place server actions POST to the API.
// ============================================================================
// WHY THIS FILE IS *NOT* "use server": every export of a "use server" file
// becomes a network endpoint the browser can call with ANY arguments. A
// generic `post(path, body)` exported that way would be an open proxy — any
// visitor could make the server send arbitrary writes with its credentials.
// So the generic helper lives here, as plain server-side code, and each
// module's actions.ts exports small actions with a FIXED path. The browser
// can only ever trigger the writes those files name.
//
// Imported only from "use server" files, so it never reaches the client
// bundle (it also reads cookies via devHeaders, which would fail there).

import { devHeaders } from "@/lib/api";

const BASE =
  process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

/** Same discriminated union every form understands (see people/actions.ts). */
export type ActionResult = { ok: true } | { ok: false; error: string };

/** Form values arrive as strings, keyed by field name. */
export type FormValues = Record<string, string>;

export async function postJson(path: string, body: unknown): Promise<ActionResult> {
  try {
    const res = await fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await devHeaders()) },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    if (!res.ok) {
      // error.rs guarantees { "error": "..." }; pass the API's words through.
      const j = await res.json().catch(() => ({}));
      return { ok: false, error: j.error ?? `Request failed (${res.status})` };
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error:
        e instanceof Error && e.message.includes("fetch")
          ? `Can't reach the API at ${BASE}. Is it running?`
          : e instanceof Error
            ? e.message
            : String(e),
    };
  }
}

/**
 * Like postJson, but hands back the API's JSON body. For actions whose
 * caller needs the result (running a report, saving one and going to it).
 */
export async function postJsonData<T>(
  path: string,
  body: unknown,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await devHeaders()) },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: j.error ?? `Request failed (${res.status})` };
    return { ok: true, data: j as T };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error && e.message.includes("fetch")
        ? `Can't reach the API at ${BASE}. Is it running?`
        : e instanceof Error ? e.message : String(e),
    };
  }
}

/** Server actions that take an id check its shape before building a path. */
export const isUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

// ---- Converters: strings from the form -> the JSON types Rust expects ----
// Empty optional fields must become null (serde reads null as None). Sending
// "" for an Option<NaiveDate> would be a 422; sending "" for an Option<i32>
// would be a 422 too. These keep that rule in one place.

/** Trimmed string; "" stays "" (for #[serde(default)] String fields). */
export const str = (v: string | undefined) => (v ?? "").trim();

/** Trimmed string or null when blank (Option<String>, Option<Uuid>, dates). */
export const opt = (v: string | undefined) => {
  const s = str(v);
  return s === "" ? null : s;
};

/** Number or null when blank. NaN can't be sent as JSON, so it's null too. */
export const optNum = (v: string | undefined) => {
  const s = str(v);
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/** Checkbox fields arrive as "true" / "false". */
export const bool = (v: string | undefined) => v === "true";

/** "a, b ,c" -> ["a","b","c"] for text[] columns. */
export const list = (v: string | undefined) =>
  str(v)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
