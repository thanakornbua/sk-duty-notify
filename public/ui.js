// Builders for the member-facing components in ui.css (modelled on shadcn/ui; no framework). DOM only via el().
import { el, face } from "/admin-common.js";
import { hhmm, lang, setLang, t } from "/i18n.js";

/** variant: default | outline | ghost. size "lg" = full width, 48px. With `href` it is a link. */
export const btn = (label, { variant = "default", size, href, ...props } = {}) =>
  el(href ? "a" : "button", { class: `btn btn--${variant}${size ? ` btn--${size}` : ""}`, href, type: href ? undefined : "button", ...props }, label);

const ICON = { info: "M12 11v5M12 8v.01", error: "M12 7v6M12 16v.01", success: "M8 12.5l2.7 2.7L16 9.500" };
function icon(kind) {
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), p = document.createElementNS(NS, "path");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
  p.setAttribute("d", `M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18${ICON[kind]}`);
  svg.append(p);
  return svg;
}

/** kind: info | success | error */
export const alert = (kind, title, body = "", action = null) =>
  el("div", { class: `alert alert--${kind}`, role: kind === "error" ? "alert" : "status" }, icon(kind),
    el("div", {}, el("strong", {}, title), body ? el("p", {}, body) : null, action));

/** Tabs with arrow keys. items: [{id, label, panel}]. Returns the tab list; panels are shown and hidden in place. */
export function tabs(name, items, selected = items[0].id) {
  const tab = (i) => el("button", { type: "button", role: "tab", id: `tab-${i.id}`, "aria-controls": i.panel.id, onclick: () => pick(i.id) }, i.label);
  const buttons = items.map(tab);
  const pick = (id, focus) => items.forEach((i, n) => {
    const on = i.id === id;
    buttons[n].setAttribute("aria-selected", String(on));
    buttons[n].tabIndex = on ? 0 : -1;
    i.panel.hidden = !on;
    if (on && focus) buttons[n].focus();
  });
  for (const i of items) { i.panel.setAttribute("role", "tabpanel"); i.panel.setAttribute("aria-labelledby", `tab-${i.id}`); }
  const list = el("div", { class: "tabs", role: "tablist", "aria-label": name }, buttons);
  list.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    pick(items[(buttons.indexOf(document.activeElement) + step + items.length) % items.length].id, true);
  });
  pick(selected);
  return list;
}

/** Emblem, app name, language switch, and an optional last action. */
export const topbar = (action = null) => el("header", { class: "topbar" },
  el("img", { src: "/brand/emblem-96.png", alt: "" }), el("span", {}, "SK Duty"), el("span", { class: "grow" }),
  btn(t("lang.other"), { variant: "ghost", onclick: () => setLang(lang() === "th" ? "en" : "th") }), action);

export const pageFoot = () => el("footer", { class: "page-foot small muted" }, el("span", {}, "SK Duty"), el("span", { "aria-hidden": "true" }, "·"),
  el("a", { href: "/credits" }, t("credits.link")));

/** Fill #id, or hide it when there is nothing to show (an empty grid row would leave a gap). */
export function put(id, ...nodes) {
  const n = nodes.filter(Boolean), box = document.getElementById(id);
  box.replaceChildren(...n);
  box.hidden = !n.length;
}
/** Alert in #id; no kind clears it. */
export const show = (id, kind, title, body, action) => put(id, kind && alert(kind, title, body, action));

/** Time of day as shown to members: "14:20", in Thai "14:20 น." */
export const clock = (ms) => `${hhmm(ms)}${lang() === "th" ? " น." : ""}`;

/** One of today's duties: start time first, its state below, and the face once checked in or missed. */
export const dutyCard = (d) => el("div", { class: `duty tone${d.mood ? ` tone--${d.mood}` : ""}` },
  el("div", { class: "num" }, el("div", { class: "start" }, hhmm(d.startAt)), el("div", { class: "small" }, `– ${clock(d.endAt)}`)),
  el("div", { class: "what" }, el("strong", {}, d.shiftName), el("div", { class: "small" }, d.location)),
  face(d, 44) ?? el("span"),
  el("div", { class: "state" }, d.status === "CHECKED_IN" ? t("liff.checkedIn", { time: hhmm(d.checkedInAt) })
    : d.status === "MISSED" ? t("liff.missed") : t("liff.window", { from: hhmm(d.opensAt), to: hhmm(d.closesAt) })));

/** The check-in just made: same panel as the top of the receipt email. `note` is an optional last line. */
export const resultPanel = (d, note = "") => el("div", { class: `result tone--${d.mood ?? "happy"}`, role: "status", tabindex: "-1" },
  face({ ...d, mood: d.mood ?? "happy" }, 88),
  el("div", { style: "margin-top:.5rem" }, t("liff.done.title")), el("div", { class: "time num" }, clock(d.checkedInAt)),
  note ? el("p", { class: "small" }, note) : null);
