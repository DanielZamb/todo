import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// Copies inspected frames into frames/{before,after}/ and writes manifest.json from the
// public parts of each packet's receipts. Run from the repository root:
//   node design/audits/c16/round-2/publish.mjs <source>...
// A source is "<side>,<packet>,<commit>,<tree>,<day>,<appearances|all>"; a packet is a private
// evidence folder holding png/ and one <appearance>-round2.jsonl per appearance. Sources are
// applied in order and a later source replaces the frames and receipts of the same side and
// appearance, so a recapture of some appearances replaces only those.
const specs = process.argv.slice(2).map((spec) => {
  const [side, packet, commit, tree, day, which] = spec.split(",");
  assert.ok(["before", "after"].includes(side) && packet && /^[0-9a-f]{40}$/u.test(commit) && /^[0-9a-f]{40}$/u.test(tree) && /^\d{4}-\d\d-\d\d$/u.test(day) && which, `Bad source ${spec}`);
  return { side, packet, commit, tree, day, which: which === "all" ? ["wide-light", "wide-dark", "compact-light", "compact-dark"] : which.split("+") };
});
assert.ok(specs.length > 0, "Usage: publish.mjs <source>...");
const out = fileURLToPath(new URL("./", import.meta.url));
const appearances = ["wide-light", "wide-dark", "compact-light", "compact-dark"];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

function* pngs(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* pngs(path);
    else if (entry.name.endsWith(".png")) yield path;
  }
}

function receipts(packet, appearance) {
  const records = readFileSync(join(packet, `${appearance}-round2.jsonl`), "utf8")
    .split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const geometry = {};
  const checks = {};
  for (const record of records) {
    if (record.kind === "editor-geometry") {
      const { kind, side, state, layout, theme, ...rest } = record;
      geometry[state] = rest;
    } else if (["copy-feedback", "copy-announcement", "editor-rest-checks", "editor-rest-look", "discard-menu", "discard-drops-draft", "save-focus", "energy-writes", "resize-survival", "compact-back-focus", "menu-version-label", "interaction-observer", "drill-history-row", "editor-id", "editor-record", "close-keeps-draft", "discard-danger", "editor-menu-copy", "escape-in-menu", "escape-in-menu-before", "escape-in-menu-after", "escape-in-menu-skipped"].includes(record.kind)) {
      const { kind, side, ...rest } = record;
      (checks[kind] ??= []).push(rest);
    }
  }
  return { geometry, checks };
}

const frames = new Map();
const receiptsBySide = { before: {}, after: {} };
const sources = [];
for (const { side, packet, commit, tree, day, which } of specs) {
  sources.push({ side, commit, tree, day, appearances: which });
  for (const file of pngs(join(packet, "png"))) {
    const path = relative(join(packet, "png"), file);
    const [screen, name] = path.split("/");
    const [state, appearance] = name.replace(/\.png$/u, "").split("--");
    assert.ok(appearances.includes(appearance), path);
    if (!which.includes(appearance)) continue;
    const bytes = readFileSync(file);
    assert.equal(bytes.subarray(1, 4).toString(), "PNG");
    const target = join(out, "frames", side, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);
    frames.set(`${side}/${path}`, { side, screen, state, appearance, path: `frames/${side}/${path}`, commit, day, sha256: sha(bytes), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });
  }
  for (const appearance of which) receiptsBySide[side][appearance] = { ...receipts(packet, appearance), commit, day };
}
const last = (side) => [...sources].reverse().find((source) => source.side === side);
const manifest = {
  reference: { commit: "1a4448eb9838989ac479eebe89021cf29548bdf0", frames: "design/reference/c16" },
  before: { commit: sources.find((s) => s.side === "before").commit, tree: sources.find((s) => s.side === "before").tree },
  after: { commit: sources.find((s) => s.side === "after").commit, tree: sources.find((s) => s.side === "after").tree },
  sources,
  frames: [...frames.values()],
  receipts: receiptsBySide,
};
manifest.frames.sort((a, b) => a.path.localeCompare(b.path));
const text = JSON.stringify(manifest, null, 2);
assert.doesNotMatch(text, /\/Users\/|\/var\/folders\/|\/private\/|file:\/\//u, "The manifest carries no machine path");
writeFileSync(join(out, "manifest.json"), `${text}\n`);
console.log(JSON.stringify({ sources: sources.length, frames: manifest.frames.length, before: manifest.frames.filter(({ side }) => side === "before").length, after: manifest.frames.filter(({ side }) => side === "after").length }));
