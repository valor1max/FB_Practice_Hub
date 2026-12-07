// GET /learn/guide/pdf — the printed study guide (training/STUDY-GUIDE.pdf).

import { readFile } from "node:fs/promises";
import path from "node:path";
import { TRAINING_DIR } from "@/lib/learn";

export async function GET() {
  try {
    const pdf = await readFile(path.join(TRAINING_DIR, "STUDY-GUIDE.pdf"));
    return new Response(pdf, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="PracticeOps-Study-Guide.pdf"',
      },
    });
  } catch {
    return new Response("No PDF yet. Build it with: node training/build-guide.mjs (needs Google Chrome)\n", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}
