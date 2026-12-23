// Sign-up flyer: drawn once on an A4 canvas (300 dpi), which is both the preview and the page of the PDF.
// The browser shapes the Thai text, so the PDF needs no embedded fonts and looks the same on every device and printer.
const DPI = 300, W = 2480, H = 3508; // A4
const mm = (v) => Math.round((v * DPI) / 25.4);
const FONT = '"IBM Plex Sans", "IBM Plex Sans Thai Looped", "Noto Sans Thai", "Leelawadee UI", Thonburi, sans-serif';
const MONO = '"IBM Plex Mono", ui-monospace, monospace';

/** Pieces a line may be broken between. Thai has no spaces, so words come from Intl.Segmenter; quotes stay with their word. */
export function pieces(text, lang) {
  const out = [];
  let glue = false;
  for (const { segment, isWordLike } of new Intl.Segmenter(lang, { granularity: "word" }).segment(text)) {
    const space = !segment.trim(), afterSpace = !out.length || !out.at(-1).trim();
    if (out.length && !space && (glue || (!isWordLike && !afterSpace))) out[out.length - 1] += segment;
    else out.push(segment);
    glue = !space && !isWordLike && (afterSpace || glue); // an opening quote takes the next word with it
  }
  return out;
}

function wrap(ctx, text, width, lang) {
  const lines = [];
  let line = "";
  for (const p of pieces(text, lang)) {
    if (line && ctx.measureText((line + p).trimEnd()).width > width) { lines.push(line.trimEnd()); line = p.trimStart(); }
    else line += p;
  }
  return [...lines, line.trimEnd()];
}

/** One flyer centred in a cell. Sizes are in mm at scale 1. `qr` is a qrcode-generator object. */
function drawFlyer(ctx, { x, y, w, h, scale }, { heading, steps, url, emblem, qr, lang }) {
  const u = (v) => mm(v * scale), font = (weight, size, family = FONT) => `${weight} ${u(size)}px ${family}`;
  const inner = w - 2 * mm(9), indent = u(6);
  ctx.font = font(600, 6);
  const head = wrap(ctx, heading, inner, lang);
  ctx.font = font(400, 3.7);
  const list = steps.map((s) => wrap(ctx, s, Math.min(inner, u(105)) - indent, lang));
  const listW = indent + Math.max(...list.flat().map((l) => ctx.measureText(l).width));
  const n = qr.getModuleCount(), cell = Math.floor(u(50) / n), side = cell * n; // whole pixels keep the edges sharp
  const parts = { emblem: u(13), gap: u(4), head: head.length * u(8.5), step: u(5.8), stepGap: u(1.2), url: u(4) };
  const listH = list.reduce((s, l) => s + l.length * parts.step, 0) + (list.length - 1) * parts.stepGap;
  let top = Math.round(y + (h - (parts.emblem + parts.head + side + listH + parts.url + 5 * parts.gap)) / 2);
  const mid = Math.round(x + w / 2);

  ctx.fillStyle = "#161616";
  ctx.textBaseline = "middle";
  if (emblem) ctx.drawImage(emblem, mid - parts.emblem / 2, top, parts.emblem, parts.emblem);
  top += parts.emblem + parts.gap;
  ctx.textAlign = "center";
  ctx.font = font(600, 6);
  for (const l of head) { ctx.fillText(l, mid, top + u(4.25)); top += u(8.5); }
  top += parts.gap;
  ctx.fillStyle = "#000";
  const left = mid - Math.floor(side / 2);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(left + c * cell, top + r * cell, cell, cell);
  top += side + 2 * parts.gap;
  ctx.fillStyle = "#161616";
  ctx.textAlign = "left";
  ctx.font = font(400, 3.7);
  const lx = Math.round(mid - listW / 2);
  list.forEach((lines, i) => {
    ctx.fillText(`${i + 1}.`, lx, top + parts.step / 2);
    for (const l of lines) { ctx.fillText(l, lx + indent, top + parts.step / 2); top += parts.step; }
    top += parts.stepGap;
  });
  top += parts.gap - parts.stepGap;
  ctx.textAlign = "center";
  ctx.fillStyle = "#525252";
  ctx.font = font(400, 2.8, MONO);
  ctx.fillText(url, mid, top + parts.url / 2, inner);
}

const LAYOUT = { 1: { cols: 1, rows: 1, scale: 1.6 }, 2: { cols: 1, rows: 2, scale: 1 }, 4: { cols: 2, rows: 2, scale: 0.85 } };

/** Draw a page of 1, 2 or 4 flyers, with dashed cutting lines between them. */
export async function drawPage(canvas, perPage, content) {
  const text = [content.heading, ...content.steps].join("");
  await Promise.all([[600, FONT], [400, FONT], [400, MONO]].map(([w, f]) => document.fonts.load(`${w} 40px ${f}`, text + content.url))).catch(() => {});
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  const { cols, rows, scale } = LAYOUT[perPage], w = W / cols, h = H / rows;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) drawFlyer(ctx, { x: c * w, y: r * h, w, h, scale }, content);
  ctx.strokeStyle = "#8d8d8d"; ctx.lineWidth = 3; ctx.setLineDash([24, 18]);
  ctx.beginPath();
  if (rows > 1) { ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); }
  if (cols > 1) { ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); }
  ctx.stroke();
}

/** One-page A4 PDF holding the canvas, losslessly compressed. */
export async function canvasPdf(canvas) {
  const { width, height } = canvas;
  const px = canvas.getContext("2d").getImageData(0, 0, width, height).data;
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < px.length; i += 4) { rgb[j++] = px[i]; rgb[j++] = px[i + 1]; rgb[j++] = px[i + 2]; }
  const image = new Uint8Array(await new Response(new Blob([rgb]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  const page = "q 595.28 0 0 841.89 0 0 cm /I Do Q";
  const objects = [
    ["<< /Type /Catalog /Pages 2 0 R >>"],
    ["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"],
    ["<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /I 5 0 R >> >> /Contents 4 0 R >>"],
    [`<< /Length ${page.length} >>\nstream\n${page}\nendstream`],
    [`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${image.length} >>\nstream\n`, image, "\nendstream"],
  ];
  const out = [], offsets = [];
  let size = 0;
  const add = (p) => { out.push(p); size += p.length; }; // every string is ASCII, so length = bytes
  add("%PDF-1.4\n");
  objects.forEach((parts, i) => { offsets.push(size); add(`${i + 1} 0 obj\n`); parts.forEach(add); add("\nendobj\n"); });
  const xref = size;
  add(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  add(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(out, { type: "application/pdf" });
}
