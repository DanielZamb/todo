import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// Copies the inspected Round 3 frames into frames/{before,after}/ and writes manifest.json
// from the public parts of each packet's receipts. Run from the repository root:
//   node design/audits/c16/round-3/publish.mjs <source>...
// A source is "<side>,<packet>,<commit>,<tree>,<day>,<scene>"; a packet is a private evidence
// folder holding png/ and one <appearance>-round3-<scene>.jsonl per appearance that ran. Scene is
// frames, create, save, skip, conflict or editorconflict. A later source replaces the frames and receipts of the
// same side, scene and appearance.
const scenes = ["frames", "create", "save", "skip", "conflict", "editorconflict"];
const appearances = ["wide-light", "wide-dark", "compact-light", "compact-dark"];
const specs = process.argv.slice(2).map((spec) => {
  const [side, packet, commit, tree, day, scene] = spec.split(",");
  assert.ok(["before", "after"].includes(side) && packet && /^[0-9a-f]{40}$/u.test(commit) && /^[0-9a-f]{40}$/u.test(tree) && /^\d{4}-\d\d-\d\d$/u.test(day) && scenes.includes(scene), `Bad source ${spec}`);
  return { side, packet, commit, tree, day, scene };
});
assert.ok(specs.length > 0, "Usage: publish.mjs <source>...");
const out = fileURLToPath(new URL("./", import.meta.url));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const kinds = new Set(["round3", "series-dialog", "recurrence-row", "overview-record", "series-mount", "series-focus-return", "start-pick", "focus-ring",
  "journey-create-ui", "journey-create-public", "journey-save-public", "journey-skip-public", "journey-conflict-refused", "journey-conflict-reviewed", "journey-conflict-started", "journey-conflict-public", "journey-editor-conflict-refused", "journey-editor-conflict-reviewed", "journey-editor-conflict-started", "journey-editor-conflict-public"]);

function receipts(packet, appearance, scene) {
  const file = join(packet, `${appearance}-round3-${scene}.jsonl`);
  if (!existsSync(file)) return null;
  const checks = {};
  for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    const record = JSON.parse(line);
    if (!kinds.has(record.kind)) continue;
    const { kind, side, ...rest } = record;
    (checks[kind] ??= []).push(rest);
  }
  return checks;
}
function* pngs(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* pngs(path);
    else if (entry.name.endsWith(".png")) yield path;
  }
}

const frames = new Map();
const receiptsBySide = { before: {}, after: {} };
const sources = [];
for (const { side, packet, commit, tree, day, scene } of specs) {
  sources.push({ side, commit, tree, day, scene });
  const ran = appearances.filter((appearance) => existsSync(join(packet, `${appearance}-round3-${scene}.jsonl`)));
  assert.ok(ran.length > 0, `No ${scene} receipts in ${packet}`);
  const stated = new Set();
  for (const appearance of ran) {
    const checks = receipts(packet, appearance, scene);
    ((receiptsBySide[side][scene] ??= {})[appearance] = { checks, commit, day });
    for (const record of checks.round3 ?? []) stated.add(record.journey);
  }
  for (const file of pngs(join(packet, "png"))) {
    const path = relative(join(packet, "png"), file);
    const [screen, name] = path.split("/");
    const [state, appearance] = name.replace(/\.png$/u, "").split("--");
    assert.ok(appearances.includes(appearance), path);
    // Frames of this packet belong to the appearances that ran this scene.
    if (!ran.includes(appearance)) continue;
    const bytes = readFileSync(file);
    assert.equal(bytes.subarray(1, 4).toString(), "PNG");
    const target = join(out, "frames", side, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);
    frames.set(`${side}/${path}`, { side, screen, state, appearance, scene, path: `frames/${side}/${path}`, commit, day, sha256: sha(bytes), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });
  }
}
const first = (side) => sources.find((source) => source.side === side);
// The build a side is reported as is its latest source; every build that contributed frames is listed, in order.
const latest = (side) => sources.filter((source) => source.side === side).at(-1);
const builds = (side) => [...new Map(sources.filter((source) => source.side === side).map(({ commit, tree }) => [commit, { commit, tree }])).values()];
const manifest = {
  reference: { commit: "1a4448eb9838989ac479eebe89021cf29548bdf0", frames: "design/reference/c16", locked: "design/reference/c16/locked-series" },
  before: { commit: latest("before")?.commit ?? null, tree: latest("before")?.tree ?? null },
  after: { commit: latest("after")?.commit ?? null, tree: latest("after")?.tree ?? null, builds: builds("after") },
  sources,
  frames: [...frames.values()].sort((a, b) => a.path.localeCompare(b.path)),
  receipts: receiptsBySide,
};
const text = JSON.stringify(manifest, null, 2);
assert.doesNotMatch(text, /\/Users\/|\/var\/folders\/|\/private\/|file:\/\//u, "The manifest carries no machine path");
writeFileSync(join(out, "manifest.json"), `${text}\n`);
console.log(JSON.stringify({ sources: sources.length, frames: manifest.frames.length, before: manifest.frames.filter(({ side }) => side === "before").length, after: manifest.frames.filter(({ side }) => side === "after").length }));
