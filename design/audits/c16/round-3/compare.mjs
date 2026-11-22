import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

// Measures the Series dialog of a capture against a locked original, both 2560x1854 at 2x
// (1280x927 CSS px), from pixels alone, so the original needs no DOM. Every position is in CSS
// px relative to the dialog's top edge, and the report says how far After is from the original.
// Usage: node compare.mjs <out.json> <name>=<original.png>=<after.png> ...
function decode(path) {
  const buffer = readFileSync(path);
  assert.equal(buffer.subarray(1, 4).toString(), "PNG");
  let pos = 8, width = 0, height = 0, channels = 0;
  const data = [];
  while (pos < buffer.length) {
    const length = buffer.readUInt32BE(pos), type = buffer.subarray(pos + 4, pos + 8).toString(), body = buffer.subarray(pos + 8, pos + 8 + length);
    pos += 12 + length;
    if (type === "IHDR") { width = body.readUInt32BE(0); height = body.readUInt32BE(4); assert.equal(body[8], 8); channels = { 2: 3, 6: 4 }[body[9]]; assert.equal(body[12], 0); }
    else if (type === "IDAT") data.push(body);
  }
  const raw = inflateSync(Buffer.concat(data)), stride = width * channels;
  const rows = []; let prev = Buffer.alloc(stride);
  for (let y = 0, i = 0; y < height; y++) {
    const filter = raw[i++], line = Buffer.from(raw.subarray(i, i + stride)); i += stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? line[x - channels] : 0, b = prev[x], c = x >= channels ? prev[x - channels] : 0;
      let add = 0;
      if (filter === 1) add = a; else if (filter === 2) add = b; else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      line[x] = (line[x] + add) & 255;
    }
    rows.push(line); prev = line;
  }
  return { width, height, channels, rows, at: (x, y) => { const row = rows[Math.round(y * 2)], o = Math.round(x * 2) * channels; return [row[o], row[o + 1], row[o + 2]]; } };
}
const dark = (p) => 255 - Math.min(...p);
// Horizontal runs along y in [x0, x1) (CSS px).
function hruns(img, y, x0, x1, tol = 4) {
  const out = []; let last = null, start = x0;
  for (let x = x0; x < x1; x += 0.5) { const c = img.at(x, y); if (!last || Math.max(...c.map((v, i) => Math.abs(v - last[i]))) > tol) { if (last) out.push([start, x, last]); start = x; last = c; } }
  out.push([start, x1, last]); return out;
}
// Vertical runs of ink along x in [x0, x1) (CSS px), bounded by y0..y1.
function bands(img, x0, x1, y0, y1, tol, gap, bg = [255, 255, 255]) {
  const out = []; let cur = null;
  for (let y = y0 * 2; y < Math.min(y1 * 2, img.height); y++) {
    let busy = false;
    for (let x = x0 * 2; x < x1 * 2 && !busy; x++) { const o = x * img.channels, r = img.rows[y]; if (Math.max(Math.abs(r[o] - bg[0]), Math.abs(r[o + 1] - bg[1]), Math.abs(r[o + 2] - bg[2])) > tol) busy = true; }
    if (busy) { if (cur) cur[1] = y; else cur = [y, y]; }
    else if (cur && y - cur[1] > gap * 2) { out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out.map(([s, e]) => [s / 2, (e + 1) / 2]);
}
function runs(img, x, y0, y1, tol = 5) {
  const out = []; let last = null, start = y0;
  for (let y = y0; y < y1; y += 0.5) { const c = img.at(x, y); if (!last || Math.max(...c.map((v, i) => Math.abs(v - last[i]))) > tol) { if (last) out.push([start, y, last]); start = y; last = c; } }
  out.push([start, y1, last]); return out;
}
// The fill colours of the dialog: every colour that covers at least 1,000 CSS px^2 of it (a control's fill: interior pixels only, so a 1px edge is never counted), with its area.
// Edges are the same in both appearances; fills are what a Dark dialog gets wrong (a control that
// paints the page background where the original is transparent on the dialog surface).
function palette(img, x0, y0, x1, y1, minArea = 1000) {
  const counts = new Map();
  const keyAt = (x, y) => { const o = x * img.channels, row = img.rows[y]; return ((row[o] >> 2) << 16) | ((row[o + 1] >> 2) << 8) | (row[o + 2] >> 2); };
  // Only interior pixels count: one whose neighbours one CSS px away (two device px) have the same colour, so a
  // 1px edge, which lands on half a pixel when the dialog is half a pixel off, is never a fill.
  for (let y = Math.round(y0 * 2) + 2; y < Math.round(y1 * 2) - 2; y++) {
    for (let x = Math.round(x0 * 2) + 2; x < Math.round(x1 * 2) - 2; x++) {
      const key = keyAt(x, y);
      if (keyAt(x - 2, y) !== key || keyAt(x + 2, y) !== key || keyAt(x, y - 2) !== key || keyAt(x, y + 2) !== key) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts].map(([key, n]) => ({ color: [((key >> 16) & 63) << 2, ((key >> 8) & 63) << 2, (key & 63) << 2], area: n / 4 })).filter((c) => c.area >= minArea).sort((p, q) => q.area - p.area);
}
function comparePalettes(original, after) {
  const near = (c, d) => c.every((v, i) => Math.abs(v - d[i]) <= 6);
  const missing = original.filter((o) => !after.some((a) => near(o.color, a.color)));
  const extra = after.filter((a) => !original.some((o) => near(o.color, a.color)));
  return { original: original.length, after: after.length, missing, extra, equal: missing.length === 0 && extra.length === 0 };
}
function measure(img) {
  // The dialog panel is the white run through x = 640 that holds the title.
  const column = runs(img, 1100, 20, 900).filter(([s, e]) => e - s > 400).sort((a, b) => b[1] - b[0] - (a[1] - a[0]));
  assert.ok(column.length > 0, "No dialog panel found");
  const [top, bottom] = [column[0][0], column[0][1]];
  const rel = (v) => Math.round((v - top) * 2) / 2;
  const left = bands(img, 207, 262, top + 6, bottom - 6, 100, 2, img.at(1100, top + 100)).map(([s, e]) => [rel(s), rel(e)]);
  const border = runs(img, 450, top, bottom, 8).filter(([s, e, c]) => e - s >= 0.5 && e - s <= 2 && c[0] < 240).map(([s]) => rel(s));
  // The Create/Save button: the primary fill (green) run along x = 1040, and the footer rule above it.
  const fill = runs(img, 1040, top + 300, bottom, 40).filter(([s, e, c]) => e - s >= 25 && c[0] < 60 && c[1] > 90 && c[2] < 120).map(([s, e]) => [rel(s), rel(e)]);
  const panel = runs(img, 635, top, bottom, 4).filter(([s, e]) => e - s > 300).map(([s, e]) => [rel(s), rel(e)]);
  // The pattern cards' outer edges (left of the first, right of the second) and the Rhythm panel's, at a row
  // inside the first card between its glyph and its name.
  const row = hruns(img, top + 185, 200, 1100, 4).filter(([a, b]) => b - a >= 0.5);
  const first = row.find(([, , c]) => c.some((v) => v < 252)), panelRun = row.filter(([a, b]) => b - a > 300).at(-1);
  const inked = row.filter(([a, b, c]) => a < 600 && c.some((v) => v < 250));
  const cards = inked.length ? [inked[0][0], inked.at(-1)[1]] : null;
  // The left column only: the Rhythm panel's cells depend on the capture day (past days draw lighter), the controls do not.
  const colors = palette(img, 175, top + 6, 600, bottom - 6);
  return { top, bottom, height: bottom - top, left, colors, cards, panelX: panelRun ? [panelRun[0], panelRun[1]] : null, divider: border.at(-1) ?? null, fill: fill.at(-1) ?? null, panel: panel[0] ?? null };
}
const delta = (a, b) => (a == null || b == null ? null : Math.round((b - a) * 2) / 2);
const report = {};
for (const spec of process.argv.slice(3)) {
  const [name, original, after] = spec.split("=");
  const o = measure(decode(original)), a2 = measure(decode(after)), a = a2;
  const pair = (x, y) => (x && y && x.length === y.length ? x.map((v, i) => ({ original: v, after: y[i], delta: delta(v[0], y[i][0]), heightDelta: delta(v[1] - v[0], y[i][1] - y[i][0]) })) : { mismatch: [x?.length ?? null, y?.length ?? null] });
  const left = pair(o.left, a.left);
  const worst = Array.isArray(left) ? Math.max(...left.map((l) => Math.abs(l.delta)), ...left.map((l) => Math.abs(l.heightDelta))) : null;
  report[name] = {
    dialogHeight: { original: o.height, after: a.height, delta: delta(o.height, a.height) },
    left, leftWorstDelta: worst,
    button: { original: o.fill, after: a.fill, topDelta: delta(o.fill?.[0], a.fill?.[0]), heightDelta: o.fill && a.fill ? delta(o.fill[1] - o.fill[0], a.fill[1] - a.fill[0]) : null },
    panel: { original: o.panel, after: a.panel, topDelta: delta(o.panel?.[0], a.panel?.[0]), heightDelta: o.panel && a.panel ? delta(o.panel[1] - o.panel[0], a.panel[1] - a.panel[0]) : null },
    fills: comparePalettes(o.colors, a2.colors),
    columns: { original: { cards: o.cards, panelX: o.panelX }, after: { cards: a.cards, panelX: a.panelX } },
    divider: { original: o.divider, after: a.divider, delta: delta(o.divider, a.divider) },
  };
}
// The Day of month input's focus ring: the colours down a column through the input, in the original (which has
// it focused) and in the capture, as runs of at least 1 CSS px.
if (report["monthly-date"]) {
  const [, original, after] = process.argv.slice(3).find((spec) => spec.startsWith("monthly-date=")).split("=");
  // The ring's structure, sampled every half pixel and compressed: R is the ring colour, W the page, F the input's
  // fill. The original shows R W R F R W R (an outline, a gap, the edge, the fill, the edge, a gap, an outline);
  // the capture must show the same, each band within 1px of the original's.
  const pattern = (path) => {
    const img = decode(path), samples = [];
    for (let y = 540; y < 610; y += 0.5) samples.push([y, img.at(400, y)]);
    const dark = samples.map(([, c]) => c).reduce((a, c) => (c[0] + c[1] + c[2] < a[0] + a[1] + a[2] ? c : a));
    const kind = (c) => (c.every((v, i) => Math.abs(v - dark[i]) <= 14) ? "R" : c.every((v) => v >= 252) ? "W" : "F");
    const out = [];
    for (const [y, c] of samples) {
      const k = kind(c);
      if (out.at(-1)?.kind === k) out.at(-1).width += 0.5; else out.push({ kind: k, width: 0.5, from: y });
    }
    return { ring: dark, bands: out.filter((band) => band.width >= 1 || band.kind === "R") };
  };
  const o = pattern(original), a = pattern(after);
  const letters = (p) => p.bands.map((band) => band.kind).join("");
  // The edge's half-pixel antialiasing can split a band; compare the letters with repeats merged.
  const merged = (text) => text.replace(/(.)\1+/gu, "$1");
  const ringMatches = merged(letters(o)) === merged(letters(a)) && merged(letters(o)) === "WRWRFRWRW";
  const ringBands = (p) => p.bands.filter((band) => band.kind !== "W" || band.from > 549).map((band) => band.width);
  report["monthly-date"].ring = { column: 400, original: o, after: a, matches: ringMatches };
  assert.ok(ringMatches, `The focused Day of month ring has the original's structure: ${merged(letters(o))} against ${merged(letters(a))}`);
}
writeFileSync(process.argv[2], `${JSON.stringify(report, null, 2)}\n`);
for (const [name, r] of Object.entries(report)) console.log(name, "height", r.dialogHeight.delta, "left worst", r.leftWorstDelta, "button top", r.button.topDelta, "h", r.button.heightDelta, "panel top", r.panel.topDelta, "h", r.panel.heightDelta);
