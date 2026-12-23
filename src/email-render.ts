/**
 * Email layout: one structured document rendered twice, as plain text and as HTML (multipart/alternative).
 * The HTML is table-based with inline styles (what Gmail, Outlook and phone mail apps render reliably): one white card on
 * gray that leads with the fact the member needs (the check-in time, or when and where the duty is), then details, then one
 * full-width button. App colours; Tahoma or the phone's own font for Thai (mail apps do not load web fonts). The emblem is
 * loaded from PUBLIC_URL. Every dynamic value is HTML-escaped.
 */

export type Tone = "green" | "yellow" | "magenta" | "blue" | "gray";

export interface EmailDoc {
  lang: "th" | "en";
  subject: string;
  /** Inbox preview line (hidden in the body). */
  preheader: string;
  title: string;
  badge?: { text: string; tone: Tone };
  intro?: string;
  /** The one result of the message, large, in the badge's colour with the badge under it (check-in time). */
  hero?: { label: string; value: string; imageUrl?: string };
  /** Duty blocks: time on the left, shift and place on the right. `listed`: the plain text shows them as bullets (else `rows` has them). */
  duties?: { start: string; end: string; shift: string; location: string; line: string }[];
  dutiesListed?: boolean;
  dutyTone?: Tone;
  /** Label/value table. "text": plain text only, because the HTML already shows it in the hero or a duty block. */
  rows?: [label: string, value: string, only?: "text"][];
  note?: string;
  cta?: { label: string; url: string };
  /** Shown under the button, before the link itself. */
  linkHint?: string;
  footer: { note: string; linkLabel: string; url: string };
  emblemUrl?: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const FONT = "'IBM Plex Sans','IBM Plex Sans Thai','Noto Sans Thai',Thonburi,'Leelawadee UI',Tahoma,'Segoe UI',Helvetica,Arial,sans-serif";
const C = { text: "#161616", text2: "#525252", bg: "#f4f4f4", card: "#ffffff", border: "#e0e0e0", blue: "#0f62fe" };
/** Panel background and text (all at least 7:1). */
const TONE: Record<Tone, { bg: string; fg: string }> = {
  green: { bg: "#defbe6", fg: "#0e6027" },
  yellow: { bg: "#fcf4d6", fg: "#5c4400" },
  magenta: { bg: "#fff0f7", fg: "#9f1853" },
  blue: { bg: "#edf5ff", fg: "#0043ce" },
  gray: { bg: C.bg, fg: C.text },
};

export function renderText(d: EmailDoc): string {
  const out: string[] = [d.title];
  if (d.badge) out.push(`[${d.badge.text}]`);
  if (d.intro) out.push("", d.intro);
  if (d.dutiesListed && d.duties?.length) out.push("", ...d.duties.map((x) => `• ${x.line}`));
  if (d.rows?.length) out.push("", ...d.rows.map(([k, v]) => `${k}: ${v}`));
  if (d.note) out.push("", d.note);
  if (d.cta) out.push("", `${d.cta.label}: ${d.cta.url}`);
  out.push("", "--", `${d.footer.note} ${d.footer.linkLabel}: ${d.footer.url}`);
  return out.join("\n");
}

export function renderHtml(d: EmailDoc): string {
  const font = (size: number, line: number, color = C.text, weight = 400) =>
    `font-family:${FONT};font-size:${size}px;line-height:${line}px;color:${color};font-weight:${weight};`;
  const table = (inner: string, style = "") =>
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;${style}">${inner}</table>`;
  const p = (text: string, style: string) => `<p style="margin:0 0 20px;${style}">${esc(text)}</p>`;

  const tone = TONE[d.badge?.tone ?? "gray"];
  const hero = d.hero
    ? table(`<tr><td align="center" bgcolor="${tone.bg}" style="background:${tone.bg};border-radius:8px;padding:20px 16px;">` +
        (d.hero.imageUrl ? `<img src="${esc(d.hero.imageUrl)}" width="88" height="88" alt="" style="display:block;margin:0 auto 10px;border:0;outline:none;">` : "") +
        `<div style="${font(14, 22, tone.fg)}">${esc(d.hero.label)}</div>` +
        `<div style="${font(36, 48, tone.fg, 600)}">${esc(d.hero.value)}</div>` +
        (d.badge ? `<div style="${font(16, 24, tone.fg, 600)}">${esc(d.badge.text)}</div>` : "") + `</td></tr>`, "margin:0 0 20px;")
    : d.badge
      ? `<p style="margin:0 0 16px;"><span style="display:inline-block;padding:2px 10px;border-radius:4px;background:${tone.bg};${font(14, 22, tone.fg, 600)}">${esc(d.badge.text)}</span></p>`
      : "";

  const block = TONE[d.dutyTone ?? "gray"];
  const duties = (d.duties ?? []).map((x) =>
    table(`<tr><td valign="top" width="84" bgcolor="${block.bg}" style="background:${block.bg};border-radius:8px 0 0 8px;padding:14px 0 14px 16px;white-space:nowrap;">` +
      `<div style="${font(22, 28, block.fg, 600)}">${esc(x.start)}</div><div style="${font(14, 22, C.text2)}">– ${esc(x.end)}</div></td>` +
      `<td valign="top" bgcolor="${block.bg}" style="background:${block.bg};border-radius:0 8px 8px 0;padding:14px 16px 14px 12px;">` +
      `<div style="${font(16, 28, C.text, 600)}">${esc(x.shift)}</div><div style="${font(14, 22)}">${esc(x.location)}</div></td></tr>`, "margin:0 0 8px;")).join("");

  const shown = (d.rows ?? []).filter((r) => r[2] !== "text");
  const rows = shown.length
    ? table(shown.map(([k, v], i) => {
        const line = i ? `border-top:1px solid ${C.border};` : "";
        return `<tr><td valign="top" width="36%" style="${line}padding:10px 12px 10px 0;${font(14, 22, C.text2)}">${esc(k)}</td>` +
          `<td valign="top" style="${line}padding:10px 0;${font(14, 22)}word-break:break-word;">${esc(v)}</td></tr>`;
      }).join(""), "margin:0 0 20px;")
    : "";

  const cta = d.cta
    ? table(`<tr><td align="center" bgcolor="${C.blue}" style="background:${C.blue};border-radius:6px;">` +
        `<a href="${esc(d.cta.url)}" style="display:block;padding:12px 16px;${font(16, 24, "#ffffff", 600)}text-decoration:none;">${esc(d.cta.label)}</a></td></tr>`) +
      (d.linkHint ? `<p style="margin:16px 0 0;${font(13, 20, C.text2)}">${esc(d.linkHint)}<br>` +
        `<a href="${esc(d.cta.url)}" style="color:${C.blue};word-break:break-all;">${esc(d.cta.url)}</a></p>` : "")
    : "";
  const emblem = d.emblemUrl
    ? `<img src="${esc(d.emblemUrl)}" width="40" height="40" alt="" style="display:inline-block;vertical-align:middle;border:0;outline:none;">`
    : "";
  return `<!doctype html>
<html lang="${d.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(d.subject)}</title>
</head>
<body style="margin:0;padding:0;background:${C.bg};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.bg};">${esc(d.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.bg}" style="background:${C.bg};">
<tr><td align="center" style="padding:24px 12px 32px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
<tr><td bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.border};border-radius:12px;padding:24px 20px;text-align:left;">
<div style="margin:0 0 20px;">${emblem}<span style="display:inline-block;vertical-align:middle;padding-left:${emblem ? 10 : 0}px;${font(16, 24, C.text, 600)}">SK Duty</span></div>
<h1 style="margin:0 0 ${d.intro ? 8 : 16}px;${font(24, 34, C.text, 600)}">${esc(d.title)}</h1>
${d.intro ? p(d.intro, font(16, 26)) : ""}${hero}${duties}${duties ? '<div style="height:12px;line-height:12px;font-size:0;">&nbsp;</div>' : ""}${rows}${d.note ? p(d.note, font(14, 22, C.text2)) : ""}${cta}
</td></tr>
<tr><td style="padding:16px 20px 0;text-align:left;${font(13, 20, C.text2)}">
${esc(d.footer.note)} <a href="${esc(d.footer.url)}" style="color:${C.text2};text-decoration:underline;">${esc(d.footer.linkLabel)}</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
