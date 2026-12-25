// Shared by the admin pages: Carbon UI shell, session-aware API calls, small Carbon component builders.
// Signed-in state is an HttpOnly session cookie set by /admin/api/login; this script never sees it.
import { applyStatic, lang, setLang, t } from "/i18n.js";
export { hhmm } from "/i18n.js";

/** Build DOM without innerHTML. */
export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : String(k));
  return e;
}

const back = () => encodeURIComponent(location.pathname + location.search);

export async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get("content-type") ?? "";
  const data = type.includes("json") ? await res.json() : await res.blob();
  if (res.status === 401 && path !== "/admin/api/login") { location.href = `/login?next=${back()}`; return new Promise(() => {}); }
  if (res.status === 403 && data?.error === "must_change_password") { location.href = "/account?first=1"; return new Promise(() => {}); }
  return { ok: res.ok, status: res.status, data };
}

const NAV = [["/dashboard", "nav.dashboard"], ["/management", "nav.management"], ["/sheet", "nav.sheet"], ["/admin", "nav.members"], ["/locations", "nav.locations"],
  ["/settings", "nav.settings"], ["/accounts", "nav.accounts"]];

/** ไทย / English switch (per browser). */
export const langSwitch = (kind = "ghost") => button(t("lang.other"), { kind, size: "sm", onclick: () => setLang(lang() === "th" ? "en" : "th") });

/** Require a signed-in admin, then render the Carbon UI shell header. Returns the user. */
export async function shell(active) {
  applyStatic();
  const { data } = await api("GET", "/admin/api/me");
  const user = data.user;
  if (user.mustChange && location.pathname !== "/account") { location.href = "/account?first=1"; return new Promise(() => {}); }
  const link = ([href, key]) => el("li", {}, el("a", { class: "cds--header__menu-item", href, "aria-current": href === active ? "page" : null },
    el("span", { class: "cds--text-truncate--end" }, t(key))));
  const signOut = async () => { await api("POST", "/admin/api/logout"); location.href = "/login"; };
  const header = el("header", { class: "cds--header", "aria-label": "SK Duty" },
    el("a", { class: "cds--header__name", href: "/dashboard" },
      el("img", { class: "brand-mark", src: "/brand/emblem-96.png", alt: "", width: 28, height: 28 }),
      el("span", { class: "cds--header__name--prefix" }, "SK"), "\u00a0Duty"),
    el("nav", { class: "cds--header__nav", "aria-label": "Main" }, el("ul", { class: "cds--header__menu-bar" }, NAV.map(link))),
    el("div", { class: "cds--header__global" },
      langSwitch(),
      el("a", { class: "cds--link who body", href: "/account", title: t("nav.account"), "aria-label": `${user.displayName} · ${t("nav.account")}` }, user.displayName),
      el("span", { class: "header-out" }, button(t("act.signOut"), { kind: "ghost", size: "sm", onclick: signOut }))));
  // Below 66rem the links live in a menu that opens under the header.
  const mobile = el("nav", { class: "mobile-nav", id: "mobile-nav", "aria-label": "Main", hidden: true },
    ...NAV.map(([href, key]) => el("a", { href, "aria-current": href === active ? "page" : null }, t(key))),
    el("a", { href: "/account", "aria-current": active === "/account" ? "page" : null }, `${t("nav.account")} · ${user.displayName}`),
    el("button", { type: "button", onclick: signOut }, t("act.signOut")));
  const toggle = el("button", { type: "button", class: "menu-toggle", "aria-controls": "mobile-nav", "aria-expanded": "false", "aria-label": t("nav.menu"),
    onclick: () => setMenu(mobile.hidden) }, el("span", { "aria-hidden": "true" }));
  const setMenu = (openNow) => { mobile.hidden = !openNow; toggle.setAttribute("aria-expanded", String(openNow)); };
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !mobile.hidden) { setMenu(false); toggle.focus(); } });
  document.addEventListener("click", (e) => { if (!mobile.hidden && !mobile.contains(e.target) && !toggle.contains(e.target)) setMenu(false); });
  header.prepend(toggle);
  document.body.prepend(header, mobile);
  document.body.append(footer());
  return user;
}

/** Page footer: app name and the credits page. Used on every page. */
export const footer = () => el("footer", { class: "app-footer helper" },
  el("span", {}, "SK Duty"), el("span", { "aria-hidden": "true" }, "·"),
  el("a", { class: "cds--link cds--link--sm", href: "/credits" }, t("credits.link")));

export function button(label, { kind = "primary", size, onclick, type = "button", disabled, full, id, label: name } = {}) {
  const cls = ["cds--btn", `cds--btn--${kind}`, size && `cds--btn--${size}`, full && "cds--btn--full"].filter(Boolean).join(" ");
  return el("button", { class: cls, type, onclick, disabled, id, "aria-label": name }, label);
}

/** Carbon text input. Returns the wrapper; `.input` is the <input>, `.invalid(msg)` shows/clears an error. */
export function textInput({ id, label, type = "text", helper, value, ...attrs }) {
  const input = el("input", { id, type, class: "cds--text-input", value, ...attrs });
  const req = el("div", { class: "cds--form-requirement", id: `${id}-error` });
  const help = helper ? el("div", { class: "cds--form__helper-text" }, helper) : null;
  const field = el("div", { class: "cds--text-input__field-wrapper" }, input);
  const wrap = el("div", { class: "cds--form-item cds--text-input-wrapper" },
    el("label", { for: id, class: "cds--label" }, label),
    el("div", { class: "cds--text-input__field-outer-wrapper" }, field, req), help);
  wrap.input = input;
  wrap.invalid = (msg) => {
    input.classList.toggle("cds--text-input--invalid", !!msg);
    field.toggleAttribute("data-invalid", !!msg);
    input.setAttribute("aria-invalid", msg ? "true" : "false");
    req.textContent = msg ?? "";
    req.style.display = msg ? "block" : "none";
    if (help) help.hidden = !!msg;
  };
  return wrap;
}

/** Required choice with nothing picked in advance. `.value()` = the picked option, or null. options: [[value, text]] */
export function radioGroup({ id, label, options }) {
  const wrap = el("fieldset", { class: "cds--fieldset" }, el("legend", { class: "cds--label" }, label),
    el("div", { class: "cds--radio-button-group cds--radio-button-group--vertical" }, options.map(([v, text]) => el("div", { class: "cds--radio-button-wrapper" },
      el("input", { type: "radio", class: "cds--radio-button", id: `${id}-${v}`, name: id, value: v }),
      el("label", { class: "cds--radio-button__label", for: `${id}-${v}` }, el("span", { class: "cds--radio-button__appearance" }), el("span", { class: "cds--radio-button__label-text" }, text))))));
  wrap.value = () => wrap.querySelector("input:checked")?.value ?? null;
  return wrap;
}

export function select({ id, label, options, value }) {
  const s = el("select", { id, class: "cds--select-input" }, options.map(([v, t]) => el("option", { class: "cds--select-option", value: v, selected: v === value }, t)));
  const wrap = el("div", { class: "cds--form-item" }, el("div", { class: "cds--select" },
    el("label", { for: id, class: "cds--label" }, label), el("div", { class: "cds--select-input__wrapper" }, s)));
  wrap.input = s;
  return wrap;
}

/** kind: error | warning | success | info */
export function notification(kind, title, subtitle = "") {
  return el("div", { class: `cds--inline-notification cds--inline-notification--${kind} cds--inline-notification--low-contrast`, role: kind === "error" ? "alert" : "status" },
    el("div", { class: "cds--inline-notification__details" },
      el("div", { class: "cds--inline-notification__text-wrapper" },
        el("div", { class: "cds--inline-notification__title" }, title),
        subtitle ? el("div", { class: "cds--inline-notification__subtitle" }, subtitle) : null)));
}

/** Warning for the result of quietShifts() (quiet.js), or null when no shift is affected. `fix` = what to do about it. */
export const quietWarning = (list, fix) => (list.length ? notification("warning", t("quiet.title"), [
  ...list.map((q) => el("p", {}, t(q.until ? "quiet.late" : "quiet.never", q))), el("p", {}, fix)]) : null);

/** "outside_geofence" -> "outside geofence" */
export const human = (code) => String(code).replace(/_/g, " ");

/** color: green | red | magenta | purple | blue | cyan | teal | gray | cool-gray | warm-gray | high-contrast | outline */
export const tag = (text, color = "gray") => el("span", { class: `cds--tag cds--tag--${color} cds--tag--sm` }, el("span", { class: "cds--tag__label" }, text));

const TIMING = { happy: "liff.done.onTime", meh: "liff.done.late", angry: "liff.done.veryLate" };
/**
 * Illustrated face for a duty's check-in timing (server's `mood`: happy | meh | angry), or null. The face replaces the words
 * "on time / late / very late" on screen; they are only its alt text, for screen readers ("missed" is always written out).
 */
export const face = (d, size = 28) => (d.mood
  ? el("img", { src: `/faces/${d.mood}.svg`, width: size, height: size, alt: d.status === "MISSED" ? "" : t(TIMING[d.mood]), class: "face" }) : null);

/** Carbon data table. rows: arrays of cell content. phone: "people" | "duties" | "history" = a card per row on phones (app.css, .table-cards);
 * the roles keep it a table for screen readers there. onRow(i): the whole row can be pressed (the row still needs a real button). */
export function dataTable({ title, description, columns, rows, empty = t("common.none"), toolbar, phone, onRow }) {
  const role = (name) => (phone ? { role: name } : {});
  const body = rows.length
    ? rows.map((r, i) => el("tr", { ...role("row"), ...(onRow ? { class: "row-press", onclick: () => onRow(i) } : {}) },
      r.map((c, j) => el("td", { ...role("cell"), ...(phone ? { "data-label": columns[j] } : {}) }, c))))
    : [el("tr", {}, el("td", { colspan: columns.length, class: "secondary" }, empty))];
  return el("div", { class: "cds--data-table-container" },
    title ? el("div", { class: "cds--data-table-header" },
      el("h2", { class: "cds--data-table-header__title" }, title),
      description ? el("p", { class: "cds--data-table-header__description" }, description) : null) : null,
    toolbar ? el("section", { class: "cds--table-toolbar" }, el("div", { class: "cds--toolbar-content" }, toolbar)) : null,
    el("div", { class: "cds--data-table-content table-scroll" },
      el("table", { class: `cds--data-table cds--data-table--sm${phone ? ` table-cards table-cards--${phone}` : ""}`, ...role("table") },
        el("thead", role("rowgroup"), el("tr", role("row"), columns.map((c) => el("th", { scope: "col", ...role("columnheader") }, el("div", { class: "cds--table-header-label" }, c))))),
        el("tbody", role("rowgroup"), body))));
}

/** Carbon modal. Resolves true on the primary button, false on cancel / Escape. `validate` may be async; a returned text keeps it open.
 * `body` may be a function of close(value), for extra buttons that end the dialog with their own value. */
export function modal({ title, label, body, primary = t("act.done"), secondary = t("act.cancel"), danger = false, validate }) {
  return new Promise((resolve) => {
    const err = el("div");
    const ok = button(primary, { kind: danger ? "danger" : "primary" });
    const cancel = secondary ? button(secondary, { kind: "secondary" }) : null;
    const box = el("div", { class: "cds--modal is-visible", role: "presentation" },
      el("div", { class: "cds--modal-container cds--modal-container--sm", role: "dialog", "aria-modal": "true", "aria-label": title },
        el("div", { class: "cds--modal-header" },
          label ? el("h2", { class: "cds--modal-header__label" }, label) : null,
          el("h3", { class: "cds--modal-header__heading" }, title)),
        el("div", { class: "cds--modal-content" }, typeof body === "function" ? body((v) => close(v)) : body, err),
        el("div", { class: "cds--modal-footer cds--btn-set" }, cancel, ok)));
    const close = (v) => { box.remove(); document.removeEventListener("keydown", esc); resolve(v); };
    const esc = (e) => { if (e.key === "Escape") close(false); };
    ok.addEventListener("click", async () => {
      ok.disabled = true;
      let problem;
      try { problem = await validate?.(); } catch (e) { problem = String(e); } finally { ok.disabled = false; }
      if (!box.isConnected) return; // cancelled meanwhile
      if (problem) { err.replaceChildren(notification("error", problem)); return; }
      close(true);
    });
    cancel?.addEventListener("click", () => close(false));
    document.addEventListener("keydown", esc);
    document.body.append(box);
    (box.querySelector("textarea, input") ?? ok).focus();
  });
}

export const bangkokToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
