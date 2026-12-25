// Small SVG charts for the dashboard: no library, colors from app.css (--chart-*), text in Carbon text tokens.
// Every chart has a hover/keyboard tooltip here and a table twin on the page.
import { el } from "/admin-common.js";

const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, v);
  for (const k of kids.flat()) if (k) e.append(k);
  return e;
};
const text = (x, y, s, attrs = {}) => { const e = svg("text", { x, y, class: "chart-text", ...attrs }); e.textContent = s; return e; };

/** Clean tick values from 0 (or `min`) up to at least `max`. */
function ticks(min, max, count = 4) {
  const raw = Math.max(max - min, 1) / count, p = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw));
  const out = [];
  for (let v = Math.floor(min / step) * step; out.length === 0 || out[out.length - 1] < max; v += step) out.push(v);
  return out;
}

/** Legend: [{name, color, dot?}], or {name, ref: true} for a dashed reference line. */
export const legend = (items) => el("ul", { class: "chart-legend helper" }, items.map((s) =>
  el("li", {}, el("span", s.ref ? { class: "chart-key--ref" } : { class: `chart-key${s.dot ? " chart-key--dot" : ""}`, style: `background:var(${s.color})` }), s.name)));

/**
 * Frame shared by both charts: redraws on resize, one tab stop, arrow keys move between items, tooltip for the active one.
 * draw(width) -> {node, items: [{x, y, mark}], pick(px, py) -> index}; tip(i) -> [heading, [[value, name, color?]]]
 */
function frame(label, draw, tip) {
  const box = el("div", { class: "chart", tabindex: 0, role: "group", "aria-label": label });
  const pop = el("div", { class: "chart-tip", role: "status", hidden: true });
  let now, active = -1, width = 0;
  const show = (i) => {
    now.items[active]?.mark.classList.remove("is-active");
    active = i;
    const it = now.items[i];
    pop.hidden = !it;
    if (!it) return;
    it.mark.classList.add("is-active");
    const [head, rows] = tip(i);
    pop.replaceChildren(el("div", { class: "helper" }, head), ...rows.map(([v, name, color]) => el("div", { class: "chart-tip__row" },
      el("span", { class: "chart-tip__key", style: color ? `background:var(${color})` : null }), el("strong", {}, String(v)), el("span", {}, name))));
    pop.style.left = `${Math.max(0, Math.min(it.x + 12 + pop.offsetWidth > width ? it.x - 12 - pop.offsetWidth : it.x + 12, width - pop.offsetWidth))}px`;
    pop.style.top = `${Math.max(0, it.y - 12)}px`;
  };
  const render = () => {
    const w = Math.floor(box.clientWidth);
    if (!w || w === width) return;
    width = w; active = -1; pop.hidden = true;
    now = draw(w);
    box.replaceChildren(now.node, pop);
  };
  box.addEventListener("pointermove", (e) => { const r = box.getBoundingClientRect(); if (now) show(now.pick(e.clientX - r.left, e.clientY - r.top)); });
  box.addEventListener("pointerleave", () => now && show(-1));
  box.addEventListener("focus", () => { if (now?.items.length && box.matches(":focus-visible")) show(now.items.length - 1); });
  box.addEventListener("blur", () => now && show(-1));
  box.addEventListener("keydown", (e) => {
    const n = now?.items.length, to = { ArrowRight: active + 1, ArrowLeft: active - 1, Home: 0, End: n - 1 }[e.key];
    if (e.key === "Escape") show(-1);
    if (to === undefined || !n) return;
    e.preventDefault();
    show(Math.max(0, Math.min(n - 1, to)));
  });
  new ResizeObserver(render).observe(box);
  return box;
}

const H = 240, TOP = 12, BOTTOM = 28, LEFT = 40;
const yAxis = (vals, y, w, fmt = String) => vals.map((v) => [
  svg("line", { x1: LEFT, x2: w, y1: y(v), y2: y(v), class: "chart-grid" }), text(LEFT - 8, y(v) + 4, fmt(v), { "text-anchor": "end" })]).flat();
/** As many x labels as fit, counted back from the newest. */
const xLabels = (items, x, w, minGap = 64) => {
  const every = Math.max(1, Math.ceil(items.length * minGap / (w - LEFT)));
  return items.map((s, i) => ((items.length - 1 - i) % every ? null : text(Math.min(Math.max(x(i), LEFT + 16), w - 24), H - 8, s, { "text-anchor": "middle" })));
};

/** Stacked columns. buckets: [{label, title, values: []}], series: [{name, color}] in stacking order from the baseline. */
export function stackedColumns({ label, buckets, series, extra }) {
  return frame(label, (w) => {
    const max = Math.max(1, ...buckets.map((b) => b.values.reduce((a, v) => a + v, 0)));
    const tk = ticks(0, max), topV = tk[tk.length - 1], y = (v) => H - BOTTOM - (v / topV) * (H - BOTTOM - TOP);
    const slot = (w - LEFT) / buckets.length, bw = Math.min(24, Math.max(2, slot * 0.7)), cx = (i) => LEFT + slot * (i + 0.5);
    const items = buckets.map((b, i) => {
      const g = svg("g", { class: "chart-mark" }), last = b.values.findLastIndex((v) => v > 0);
      let sum = 0;
      b.values.forEach((v, k) => {
        if (!v) return;
        const y0 = y(sum), y1 = y(sum += v), x = cx(i) - bw / 2, gap = k === last ? 0 : Math.min(2, (y0 - y1) / 2), h = y0 - y1 - gap, t = y1 + gap;
        const r = k === last ? Math.min(4, bw / 2, h) : 0;
        g.append(svg("path", { d: `M${x},${t + h}V${t + r}Q${x},${t} ${x + r},${t}H${x + bw - r}Q${x + bw},${t} ${x + bw},${t + r}V${t + h}Z`, style: `fill:var(${series[k].color})` }));
      });
      return { x: cx(i), y: y(sum), mark: g };
    });
    return {
      node: svg("svg", { width: w, height: H, "aria-hidden": "true" }, yAxis(tk, y, w), items.map((i) => i.mark), xLabels(buckets.map((b) => b.label), cx, w)),
      items, pick: (px) => (px < LEFT ? -1 : Math.min(buckets.length - 1, Math.floor((px - LEFT) / slot))),
    };
  }, (i) => [buckets[i].title, [...series.map((s, k) => [buckets[i].values[k], s.name, s.color]), ...(extra?.(i) ?? [])]]);
}

/** Dots over time. points: [{label, title, y, color, rows}], lines: [y] = dashed reference lines, named in the legend. */
export function dots({ label, points, lines, yLabel }) {
  return frame(label, (w) => {
    const ys = [...points.map((p) => p.y), ...lines];
    const tk = ticks(Math.min(...ys), Math.max(...ys)), lo = tk[0], hi = tk[tk.length - 1];
    const y = (v) => H - BOTTOM - ((v - lo) / (hi - lo)) * (H - BOTTOM - TOP), slot = (w - LEFT) / points.length, cx = (i) => LEFT + slot * (i + 0.5);
    const items = points.map((p, i) => ({ x: cx(i), y: y(p.y), mark: svg("circle", { cx: cx(i), cy: y(p.y), r: 5, class: "chart-mark chart-dot", style: `fill:var(${p.color})` }) }));
    return {
      node: svg("svg", { width: w, height: H, "aria-hidden": "true" }, yAxis(tk, y, w, yLabel),
        lines.map((l) => svg("line", { x1: LEFT, x2: w, y1: y(l), y2: y(l), class: "chart-ref" })),
        items.map((i) => i.mark),
        xLabels(points.map((p) => p.label), cx, w)),
      items, pick: (px) => (px < LEFT ? -1 : Math.min(points.length - 1, Math.floor((px - LEFT) / slot))),
    };
  }, (i) => [points[i].title, points[i].rows]);
}

/** Aligned bars, one per row, each out of 100. rows: [{name, note, pct}] (pct null = nothing to show yet). */
export const meters = (rows, noData) => el("ul", { class: "meters" }, rows.map((r) => el("li", {},
  el("div", { class: "meters__name" }, el("span", {}, r.name), el("span", { class: "helper" }, r.note)),
  el("div", { class: "meters__track", "aria-hidden": "true" }, el("div", { style: `width:${r.pct ?? 0}%` })),
  el("strong", { class: "meters__value" }, r.pct === null ? noData : `${r.pct}%`))));
