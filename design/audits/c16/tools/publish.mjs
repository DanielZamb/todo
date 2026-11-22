import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const workspace = fileURLToPath(new URL("../../../../", import.meta.url));
const scratch = realpathSync(join(workspace, ".scratch/evidence/P1-electron-design-fidelity"));
const args = process.argv.slice(2);
const supplement = args[0] === "--supplement";
if (supplement) args.shift();
const manifestPath = join(workspace, supplement
  ? "design/audits/c16/state-supplement/state-manifest.json"
  : "design/audits/c16/capture-manifest.json");
const destinations = supplement ? {
  candidate: "design/audits/c16/state-supplement/candidate",
  rewrite: "design/audits/c16/state-supplement/rewrite",
} : {
  candidate: "design/reference/c16",
  rewrite: "design/audits/c16/rewrite",
  held: "design/audits/c16/held-recurrence",
};
const renderer = {
  candidate: "Pinned candidate 16 renderer, protected non-showing verification host",
  rewrite: "Stock rewrite scratch main, preload and renderer, non-showing host entry",
  held: "Held Recurrence scratch main, preload and renderer, non-showing host entry",
};
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const privateText = /(?:ses|tok)_[\da-f]{64}|\/Users\/|\/private\/var\/|\/var\/folders\/|file:\/\//iu;
const readRecords = (path) =>
  readFileSync(path, "utf8").split("\n").filter((line) => line.startsWith("{")).map(JSON.parse);

function inspectPng(bytes, width, height) {
  assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(bytes.readUInt32BE(16), width);
  assert.equal(bytes.readUInt32BE(20), height);
  for (let offset = 8; offset + 12 <= bytes.length; ) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    assert.ok(offset + length + 12 <= bytes.length);
    assert.ok(!["tEXt", "zTXt", "iTXt", "eXIf"].includes(type), `Unexpected PNG metadata ${type}`);
    offset += length + 12;
    if (type === "IEND") {
      assert.equal(offset, bytes.length);
      return;
    }
  }
  throw new Error("Missing IEND");
}

const manifest = existsSync(manifestPath)
  ? JSON.parse(readFileSync(manifestPath, "utf8"))
  : { fixtures: {}, builds: {}, captures: [], lockedOriginals: [] };

function normalized(state) {
  const { kind, catalogDay, profiles, ...data } = state;
  return {
    ...data,
    profiles: profiles.map((name) => name.toLowerCase()),
  };
}

for (const argument of args) {
  const packet = realpathSync(resolve(scratch, argument));
  assert.equal(dirname(packet), scratch);
  const supervisor = readRecords(join(packet, "supervisor.jsonl"));
  const build = supervisor.find(({ kind }) => kind === "build");
  const finished = supervisor.find(({ kind }) => kind === "native-end");
  const watch = supervisor.find(({ kind }) => kind === "keychain-watch");
  assert.ok(build && finished && watch?.verdict === "clean");
  const { side, fixture, runtimeHash, ...identity } = build;
  const destination = destinations[side];
  assert.ok(destination);
  const buildId = sha256(JSON.stringify(build));
  delete identity.kind;
  manifest.builds[buildId] = {
    ...identity, side, fixture, runtimeHash, renderer: renderer[side],
  };
  for (const file of readdirSync(packet).filter((name) => /^(wide|compact)-[\w-]+\.jsonl$/u.test(name))) {
    const key = file.slice(0, -6);
    const caller = supervisor.find((record) => record.kind === "caller-exit" && record.key === key);
    if (caller?.exitCode !== 0) continue;
    const records = readRecords(join(packet, file));
    const state = records.find(({ kind }) => kind === "public-readback");
    const conflict = records.find(({ kind }) => kind === "conflict-readback");
    const target = records.find(({ kind }) => kind === "target-activation");
    const navigation = records.filter(({ kind }) => kind === "target-navigation");
    const stateEvidence = supplement ? records.filter(({ kind }) => [
      "planning-readback", "conflict-first-public", "conflict-retry-public",
      "conflict-secondary-resolved", "conflict-second-ui", "history-navigation-readback",
      "history-transport-readback", "disconnected-draft-readback",
    ].includes(kind)) : [];
    assert.ok(state);
    const verified = normalized(state);
    const fixtureId = sha256(JSON.stringify({ fixture, state: verified }));
    manifest.fixtures[fixtureId] = {
      recipe: "design/audits/c16/tools/fixture.json",
      sha256: fixture,
      ...verified,
      independentValues: ["Task ids", "event times", "Profile display casing"],
    };
    const evidenceId = sha256(JSON.stringify({ buildId, key, stateEvidence }));
    if (stateEvidence.length) {
      manifest.stateEvidence ??= {};
      manifest.stateEvidence[evidenceId] = stateEvidence;
    }
    for (const capture of records.filter(({ kind }) => kind === "capture")) {
      const { path, view, themeMatches, ...details } = capture;
      if (!themeMatches) continue;
      assert.match(path, /^[a-z-]+\/[a-z-]+--(?:wide|compact)-(?:light|dark)\.png$/u);
      const destinationFile = join(workspace, destination, path);
      const data = readFileSync(join(packet, "png", path));
      inspectPng(data, view.width * view.dpr, view.height * view.dpr);
      assert.equal(sha256(data), capture.sha256);
      const row = {
        ...details, view, buildId, fixtureId, path: relative(workspace, destinationFile),
        ...(stateEvidence.length && { evidenceId }),
        ...(capture.state === "resolved" && conflict && { publicOutcome: conflict }),
        ...(target && ["selected", "details-ready", "open"].includes(capture.state) && { target }),
        ...(navigation.length && ["editor", "dependencies"].includes(capture.screen) && { navigation }),
        profileNames: state.profiles,
        nativeInterval: {
          start: supervisor.find((record) => record.kind === "native-start")?.at,
          end: finished.at,
          watch: { matches: watch.matchCount, exclusions: watch.excludedCount, voids: watch.voidCount },
        },
      };
      delete row.kind;
      assert.doesNotMatch(JSON.stringify(row), privateText);
      const existing = manifest.captures.find((entry) => entry.path === row.path);
      if (existing) continue;
      mkdirSync(dirname(destinationFile), { recursive: true });
      writeFileSync(destinationFile, data, { flag: "wx", mode: 0o644 });
      manifest.captures.push(row);
    }
  }
}
if (!supplement) {
  const locked = join(workspace, "design/reference/c16/locked-series");
  manifest.lockedOriginals = readdirSync(locked).sort().map((file) => {
    const path = join(locked, file);
    return {
      side: "candidate",
      commit: "1a4448eb9838989ac479eebe89021cf29548bdf0",
      upstream: `design/electron/reference/series/${file}`,
      path: relative(workspace, path),
      sha256: sha256(readFileSync(path)),
    };
  });
}
for (const capture of manifest.captures) {
  if (!capture.rows) continue;
  for (const row of capture.rows) {
    const { width, height } = capture.view;
    row.viewportClipped =
      row.x < 0 || row.y < 0 || row.x + row.width > width || row.y + row.height > height;
  }
}
manifest.captures.sort((a, b) => a.path.localeCompare(b.path));
assert.doesNotMatch(JSON.stringify(manifest), privateText);
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify({ manifest: relative(workspace, manifestPath), captures: manifest.captures.length, locked: manifest.lockedOriginals.length }));
