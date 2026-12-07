// GET /learn/guide — the generated study guide (training/STUDY-GUIDE.html).
// A route handler rather than a page: the guide is a complete, standalone
// HTML document with its own print styles.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { TRAINING_DIR } from "@/lib/learn";

export async function GET() {
  try {
    const html = await readFile(path.join(TRAINING_DIR, "STUDY-GUIDE.html"));
    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  } catch {
    return new Response("No study guide yet. Build it with: node training/build-guide.mjs\n", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}
