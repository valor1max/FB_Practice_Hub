// ============================================================================
// web/lib/chartExport.ts — download a report chart as SVG or PNG.
// ============================================================================
// Browser-only (called from a click). The chart on screen is SVG styled by
// the console's CSS variables, which mean nothing outside this page, so the
// export rebuilds it as a standalone file:
//   * every element's colors, strokes and fonts are copied from the
//     browser's COMPUTED style into attributes (the current theme's real
//     colors: a dark-mode export is a dark chart);
//   * the caption, legend and heatmap scale (HTML on screen) are redrawn as
//     SVG above the plot, so the file is readable on its own;
//   * hover-only pieces (hit areas, the crosshair) are dropped.
// PNG is that SVG drawn onto a canvas at 2x, for slides and chat.

const STYLE_PROPS = [
  "fill", "fill-opacity", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
  "opacity", "font-family", "font-size", "font-weight", "font-variant-numeric",
] as const;

const NS = "http://www.w3.org/2000/svg";

function el(name: string, attrs: Record<string, string | number>, text?: string) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Copy computed styles from the live chart onto its clone, element by element. */
function inlineStyles(live: Element, clone: Element) {
  const a = [live, ...live.querySelectorAll("*")];
  const b = [clone, ...clone.querySelectorAll("*")];
  a.forEach((src, i) => {
    const dst = b[i];
    if (!dst) return;
    const cs = getComputedStyle(src);
    for (const p of STYLE_PROPS) {
      const v = cs.getPropertyValue(p);
      if (v) dst.setAttribute(p, v);
    }
    dst.removeAttribute("class");
    dst.removeAttribute("style");
    dst.removeAttribute("tabindex");
  });
}

function safeName(name: string) {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return s || "chart";
}

function download(blob: Blob, file: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = file;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Build the standalone SVG for the chart inside `fig`. */
export function chartSvg(fig: HTMLElement): { svg: SVGSVGElement; width: number; height: number } | null {
  const plot = fig.querySelector<SVGSVGElement>("svg.viz-plot");
  if (!plot) return null;
  const figStyle = getComputedStyle(fig);
  const ink = getComputedStyle(fig.querySelector(".viz-caption") ?? fig).color;
  const muted = getComputedStyle(fig.querySelector(".viz-tick") ?? fig).fill || ink;
  const font = figStyle.fontFamily;
  const pw = plot.width.baseVal.value;
  const ph = plot.height.baseVal.value;
  const pad = 16;
  const width = Math.max(pw, 320) + pad * 2;

  const header = el("g", { "font-family": font });
  let y = pad;
  const caption = fig.querySelector(".viz-caption")?.textContent?.trim();
  if (caption) {
    y += 14;
    header.append(el("text", { x: pad, y, fill: ink, "font-size": 14, "font-weight": 600 }, caption));
    y += 10;
  }
  // Legend items, wrapped to the width.
  const items = [...fig.querySelectorAll(".viz-legend li")];
  if (items.length) {
    y += 14;
    let x = pad;
    for (const li of items) {
      const key = li.querySelector<HTMLElement>(".viz-key, .viz-key-line");
      const label = li.textContent?.trim() ?? "";
      const w = 18 + label.length * 7 + 16;
      if (x + w > width - pad && x > pad) { x = pad; y += 20; }
      const isLine = key?.classList.contains("viz-key-line");
      const c = key ? getComputedStyle(key).backgroundColor : ink;
      header.append(isLine
        ? el("rect", { x, y: y - 5, width: 14, height: 2, rx: 1, fill: c })
        : el("rect", { x, y: y - 9, width: 10, height: 10, rx: 2, fill: c }));
      header.append(el("text", { x: x + 18, y, fill: ink, "font-size": 13 }, label));
      x += w;
    }
    y += 8;
  }
  // Heatmap scale: low label, the steps, high label.
  const steps = fig.querySelector(".viz-steps");
  if (steps) {
    y += 14;
    const [lo, hi] = [...steps.querySelectorAll(".muted")].map((n) => n.textContent ?? "");
    let x = pad;
    header.append(el("text", { x, y, fill: muted, "font-size": 12 }, lo));
    x += lo.length * 7 + 8;
    for (const s of steps.querySelectorAll(".viz-step")) {
      header.append(el("rect", { x, y: y - 9, width: 22, height: 10, rx: 2, fill: getComputedStyle(s).backgroundColor }));
      x += 24;
    }
    header.append(el("text", { x: x + 6, y, fill: muted, "font-size": 12 }, hi));
    y += 8;
  }
  const top = y + 10;
  const height = top + ph + pad;

  const clone = plot.cloneNode(true) as SVGSVGElement;
  inlineStyles(plot, clone);
  // Drop hover-only pieces and tooltips. Done after styles are copied, and
  // matched by position before anything is removed (styles pair elements
  // by position too).
  const liveAll = [...plot.querySelectorAll("*")];
  const cloneAll = [...clone.querySelectorAll("*")];
  liveAll.forEach((n, i) => {
    if (n.matches(".viz-hit, .viz-crosshair") || n.tagName.toLowerCase() === "title") cloneAll[i]?.remove();
  });

  const out = el("svg", { xmlns: NS, width, height, viewBox: `0 0 ${width} ${height}` }) as SVGSVGElement;
  out.append(el("rect", { x: 0, y: 0, width, height, fill: figStyle.backgroundColor || "#fff" }));
  out.append(header);
  const g = el("g", { transform: `translate(${pad} ${top})` });
  g.append(...clone.childNodes);
  out.append(g);
  return { svg: out, width, height };
}

export async function exportChart(fig: HTMLElement, name: string, format: "svg" | "png") {
  const built = chartSvg(fig);
  if (!built) return;
  const text = new XMLSerializer().serializeToString(built.svg);
  const date = new Date().toISOString().slice(0, 10);
  const base = `${safeName(name)}-${date}`;
  const svgBlob = new Blob([text], { type: "image/svg+xml;charset=utf-8" });
  if (format === "svg") return download(svgBlob, `${base}.svg`);

  const scale = 2;
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("couldn't draw the chart"));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = built.width * scale;
    canvas.height = built.height * scale;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);
    const png = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    if (png) download(png, `${base}.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}
