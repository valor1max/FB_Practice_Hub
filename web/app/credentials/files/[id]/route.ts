// ============================================================================
// /credentials/files/<person cert id> — a cert's proof file, through the console.
// ============================================================================
// A route handler, not a server action: viewing needs a real file response
// (an <img> or PDF frame points straight at GET), and uploads need more than
// a server action's 1 MB body limit. Each method forwards to ONE fixed API
// path built from a checked UUID, with the dev headers (later: the user's
// token) added here on the server.
//
//   GET    ?download=1 for an attachment, otherwise inline
//   PUT    body = the file, X-File-Name = its original name
//   DELETE remove it
//
// CROSS-SITE WRITES: PUT and DELETE are never "simple" requests, so another
// site can't send them without a CORS preflight that this app never answers.
// The Origin check below is a second, explicit lock on the same door.

import { API_BASE, devHeaders } from "@/lib/api";
import { isUuid } from "@/lib/write";

type Ctx = { params: Promise<{ id: string }> };

const MAX_BYTES = 10 * 1024 * 1024; // the API's limit (routes/creds.rs)

const fail = (status: number, error: string) => Response.json({ error }, { status });

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function apiError(res: Response): Promise<Response> {
  if (res.status === 413) return fail(422, "The file is larger than 10 MB.");
  const j = await res.json().catch(() => ({}));
  return fail(res.status, j.error ?? `Request failed (${res.status})`);
}

export async function GET(request: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isUuid(id)) return fail(400, "Invalid id.");
  const download = new URL(request.url).searchParams.has("download") ? "?download=1" : "";
  const res = await fetch(`${API_BASE}/api/creds/certs/${id}/file${download}`, {
    headers: await devHeaders(),
    cache: "no-store",
  });
  if (!res.ok) return apiError(res);
  return new Response(res.body, {
    headers: {
      // Only ever application/pdf, image/png or image/jpeg: the API sniffs
      // the bytes at upload and refuses anything else.
      "Content-Type": res.headers.get("Content-Type") ?? "application/octet-stream",
      "Content-Disposition": res.headers.get("Content-Disposition") ?? "inline",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}

export async function PUT(request: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isUuid(id)) return fail(400, "Invalid id.");
  if (!sameOrigin(request)) return fail(403, "Cross-site upload refused.");
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BYTES) return fail(422, "The file is larger than 10 MB.");

  const body = await request.arrayBuffer();
  if (body.byteLength === 0) return fail(422, "The file is empty.");
  if (body.byteLength > MAX_BYTES) return fail(422, "The file is larger than 10 MB.");
  const name = decodeURIComponent(request.headers.get("x-file-name") ?? "");

  const res = await fetch(
    `${API_BASE}/api/creds/certs/${id}/file?name=${encodeURIComponent(name)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream", ...(await devHeaders()) },
      body,
      cache: "no-store",
    },
  );
  if (!res.ok) return apiError(res);
  return Response.json(await res.json());
}

export async function DELETE(request: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isUuid(id)) return fail(400, "Invalid id.");
  if (!sameOrigin(request)) return fail(403, "Cross-site delete refused.");
  const res = await fetch(`${API_BASE}/api/creds/certs/${id}/file`, {
    method: "DELETE",
    headers: await devHeaders(),
    cache: "no-store",
  });
  if (!res.ok) return apiError(res);
  return new Response(null, { status: 204 });
}
