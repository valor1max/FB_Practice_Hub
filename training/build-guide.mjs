#!/usr/bin/env node
// Builds the offline study guide from the lessons:
//
//   node training/build-guide.mjs
//
//   training/STUDY-GUIDE.md    one Markdown file: every lesson, self-check
//                              questions, an answer key, a glossary and a
//                              quick reference
//   training/STUDY-GUIDE.html  the same, styled for screen and print
//   training/STUDY-GUIDE.pdf   printed from the HTML by headless Chrome
//                              (skipped if Chrome isn't installed)
//
// Uses `marked` from web/node_modules (cd web && npm install).

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const TRAINING = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(TRAINING);
const require = createRequire(join(ROOT, "web", "package.json"));
const { Marked } = require("marked");

// ── read the lessons ────────────────────────────────────────────────────────

export function parseLesson(text) {
  const fm = text.match(/^---\n([\s\S]*?)\n---\n/);
  const meta = {};
  if (fm) for (const line of fm[1].split("\n")) {
    const m = line.match(/^(\w+):\s*(.*)$/);
    if (m) meta[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return { meta, body: fm ? text.slice(fm[0].length) : text };
}

const lessons = readdirSync(join(TRAINING, "lessons"))
  .filter((f) => /^\d\d-.*\.md$/.test(f))
  .sort()
  .map((f) => {
    const { meta, body } = parseLesson(readFileSync(join(TRAINING, "lessons", f), "utf8"));
    return { file: f, num: f.slice(0, 2), ...meta, body };
  });

// ── transform each lesson for print ─────────────────────────────────────────

const LETTERS = "ABCDEFGH";
const answerKey = [];   // { num, title, items: [{ n, q, letter, option, why }] }
const glossary = [];    // { term, def, num, title }

function forGuide(lesson) {
  let body = lesson.body;
  // Demote headings one level so each lesson sits under a "Lesson NN" h1.
  let fence = false;
  body = body.split("\n").map((line) => {
    if (/^\s*```/.test(line)) fence = !fence;
    return !fence && /^#{1,5} /.test(line) ? "#" + line : line;
  }).join("\n");
  // Drop the lesson's own title (now an h2); the guide prints its own.
  body = body.replace(/^\s*## .*\n/, "");
  // Quizzes become numbered self-check questions; answers go to the key.
  const items = [];
  body = body.replace(/```quiz\n([\s\S]*?)\n```/g, (_, json) => {
    const q = JSON.parse(json);
    const n = items.length + 1;
    items.push({ n, q: q.q, letter: LETTERS[q.answer], option: q.options[q.answer], why: q.why });
    return `**${n}. ${q.q}**\n\n` + q.options.map((o, i) => `- ${LETTERS[i]}. ${o}`).join("\n") + "\n";
  });
  body = body.replace(/^### Check your understanding$/m, "### Self-check\n\n*Answers are in the Answer key at the end of the guide.*");
  answerKey.push({ num: lesson.num, title: lesson.title, items });
  // Collect key terms for the glossary.
  const after = body.split(/^### Key terms$/m)[1] ?? "";
  const terms = after.split(/^#{1,6} /m)[0];
  for (const line of terms.split("\n")) {
    const m = line.match(/^- \*\*(.+?)\*\*\s+—\s+(.*)$/);
    if (m) glossary.push({ term: m[1], def: m[2], num: lesson.num, title: lesson.title });
  }
  return body.trim();
}

const parts = lessons.map((l) => ({ ...l, guideBody: forGuide(l) }));
const totalMinutes = lessons.reduce((n, l) => n + Number(l.minutes || 0), 0);
const quickRef = readFileSync(join(TRAINING, "guide", "quick-reference.md"), "utf8");
const now = new Date();
const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

// ── assemble the Markdown ───────────────────────────────────────────────────

const slug = (s) => s.toLowerCase().replace(/<[^>]+>/g, "").replace(/[`*_]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

let md = `# PracticeOps Engineering Course: Study Guide

*Every lesson in one place, for reading away from the keyboard. Generated ${today}
from \`training/lessons/\`; rebuild with \`node training/build-guide.mjs\`.*

**How to use this guide.** Each lesson has the same shape: what you'll be able
to do, the ideas with real code from PracticeOps, key terms, self-check
questions, and the hands-on lab. Read a lesson here, answer its self-check on
paper, check yourself against the answer key, then do the lab at the keyboard
when you can (\`node training/check.mjs NN\` grades it). The glossary and quick
reference at the end are built for review.

**Course length:** ${lessons.length} lessons, about ${Math.round(totalMinutes / 60)} hours including labs.

## Contents

| # | Lesson | Track | Time |
|---|---|---|---|
${parts.map((l) => `| ${l.num} | [${l.title}](#${slug(`Lesson ${l.num}: ${l.title}`)}) | ${l.track} | ${l.minutes} min |`).join("\n")}
| | [Answer key](#answer-key) | | |
| | [Glossary](#glossary) | | |
| | [Quick reference](#quick-reference) | | |

`;

for (const l of parts) {
  md += `\n# Lesson ${l.num}: ${l.title}\n\n*${l.track} · about ${l.minutes} minutes.* ${l.summary}\n\n${l.guideBody}\n`;
}

md += `\n# Answer key\n\n`;
for (const k of answerKey) {
  if (!k.items.length) continue;
  md += `## Lesson ${k.num}: ${k.title}\n\n`;
  for (const it of k.items) md += `${it.n}. **${it.letter}.** ${it.option}  \n   ${it.why}\n`;
  md += "\n";
}

glossary.sort((a, b) => a.term.replace(/[^a-z0-9]/gi, "").localeCompare(b.term.replace(/[^a-z0-9]/gi, ""), "en", { sensitivity: "base" }));
md += `\n# Glossary\n\n${glossary.length} terms, alphabetical. The number is the lesson that teaches it.\n\n`;
md += glossary.map((g) => `- **${g.term}** (${g.num}): ${g.def}`).join("\n") + "\n";

md += "\n" + quickRef.trim() + "\n";

writeFileSync(join(TRAINING, "STUDY-GUIDE.md"), md);

// ── HTML ────────────────────────────────────────────────────────────────────

const marked = new Marked({ gfm: true });
marked.use({
  renderer: {
    heading({ tokens, depth, text }) {
      const inner = this.parser.parseInline(tokens);
      const cls = depth === 1 && !/Study Guide$/.test(text) ? ' class="part"' : "";
      return `<h${depth} id="${slug(text)}"${cls}>${inner}</h${depth}>\n`;
    },
  },
});

const css = `
:root { --ink:#1C2733; --muted:#5B6B7A; --line:#D8DDE0; --act:#24527A; --paper:#F6F7F5; }
* { box-sizing: border-box; }
body { font: 15px/1.6 -apple-system, "Segoe UI", system-ui, sans-serif; color: var(--ink); max-width: 860px; margin: 0 auto; padding: 32px 28px 80px; }
h1 { font-size: 28px; line-height: 1.25; margin: 0 0 12px; }
h1.part { margin-top: 64px; padding-top: 24px; border-top: 3px solid var(--act); }
h2 { font-size: 20px; margin: 32px 0 8px; }
h3 { font-size: 16px; margin: 24px 0 6px; }
h4 { font-size: 15px; margin: 18px 0 4px; }
p, ul, ol, table, pre { margin: 0 0 12px; }
a { color: var(--act); }
code { font: 13px/1.5 ui-monospace, "SF Mono", Menlo, monospace; background: var(--paper); padding: 1px 4px; border-radius: 3px; }
pre { background: var(--paper); border: 1px solid var(--line); border-radius: 6px; padding: 10px 12px; overflow-x: auto; }
pre code { background: none; padding: 0; font-size: 12.5px; }
table { border-collapse: collapse; width: 100%; font-size: 14px; }
th, td { border-bottom: 1px solid var(--line); padding: 5px 8px; text-align: left; vertical-align: top; }
th { color: var(--muted); font-weight: 600; }
blockquote { margin: 0 0 12px; padding: 4px 14px; border-left: 3px solid var(--line); color: var(--muted); }
em { color: var(--muted); }
strong em, em strong { color: inherit; }
@page { size: Letter; margin: 0.7in 0.65in; }
@media print {
  body { max-width: none; padding: 0; font-size: 11pt; }
  h1.part { break-before: page; margin-top: 0; border-top: 0; padding-top: 0; }
  h2, h3, h4 { break-after: avoid; }
  pre, table, li { break-inside: avoid; }
  a { color: inherit; text-decoration: none; }
}
`;

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PracticeOps Engineering Course: Study Guide</title>
<style>${css}</style>
</head>
<body>
${marked.parse(md)}
</body>
</html>
`;
const htmlPath = join(TRAINING, "STUDY-GUIDE.html");
writeFileSync(htmlPath, html);

// ── PDF ─────────────────────────────────────────────────────────────────────

const chromes = [
  process.env.CHROME,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);
const chrome = chromes.find((p) => existsSync(p));
const pdfPath = join(TRAINING, "STUDY-GUIDE.pdf");
let pdf = "skipped (no Chrome found; set CHROME=/path/to/chrome)";
if (chrome) {
  const r = spawnSync(chrome, ["--headless", "--disable-gpu", "--no-pdf-header-footer", `--print-to-pdf=${pdfPath}`, pathToFileURL(htmlPath).href], { encoding: "utf8", timeout: 120000 });
  pdf = r.status === 0 && existsSync(pdfPath) ? "training/STUDY-GUIDE.pdf" : `failed: ${(r.stderr || "").trim().split("\n").pop()}`;
}

const words = md.split(/\s+/).length;
console.log(`Study guide: ${lessons.length} lessons, ${answerKey.reduce((n, k) => n + k.items.length, 0)} self-check questions, ${glossary.length} glossary terms, ~${words.toLocaleString()} words.
  training/STUDY-GUIDE.md
  training/STUDY-GUIDE.html
  ${pdf}`);
