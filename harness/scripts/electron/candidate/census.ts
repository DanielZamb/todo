import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The outside census after an arm, from the supervisor's own log: every process group it recorded is empty,
// every scratch root it recorded is gone, none of its listeners (and not 4310 or 14310) is held, the future
// Todo HOME was never created and the foreground app did not change. Usage: bun census.ts <evidence dir> <run>
const [evidence, run] = process.argv.slice(2);
assert.ok(evidence && run);
const rows = readFileSync(join(evidence, `${run}.log`), "utf8")
  .split("\n")
  .filter((line) => line.startsWith("{"))
  .map((line) => JSON.parse(line) as Record<string, unknown>);
const groups = [
  ...new Set(
    rows
      .filter((row) => typeof row.pgid === "number")
      .map(({ pgid }) => pgid as number),
  ),
];
assert.ok(groups.length, "The log names no process group");
const roots = [
  ...new Set(
    rows
      .filter((row) => typeof row.root === "string")
      .map(({ root }) => root as string),
  ),
];
const ports = new Set(
  rows
    .filter((row) => row.kind === "listener")
    .map(({ port }) => port as number),
);
for (const row of rows.filter(
  (row) =>
    row.kind === "desktop-control-lease" || row.kind === "outside-control",
)) {
  const line = String(row.stdout ?? "")
    .split("\n")
    .find((entry) => entry.startsWith('{"command":'));
  if (line) ports.add(Number(JSON.parse(line).args[4]));
}
const ps = execFileSync("/bin/ps", ["-axo", "pid=,pgid=,state="], {
  encoding: "utf8",
  timeout: 2000,
});
const survivors = ps
  .trim()
  .split("\n")
  .filter((line) => groups.includes(Number(line.trim().split(/\s+/u)[1])));
const existing = roots.filter((root) => {
  try {
    lstatSync(root);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
});
const listeners = [...ports].map((port) => {
  assert.ok(
    Number.isInteger(port) && port > 0 && port !== 4310 && port !== 14310,
  );
  const result = spawnSync(
    "/usr/sbin/lsof",
    ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"],
    { encoding: "utf8", timeout: 5000 },
  );
  return {
    port,
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
});
const control = spawnSync(
  "/usr/sbin/lsof",
  ["-nP", "-iTCP:14310", "-sTCP:LISTEN", "-Fp"],
  { encoding: "utf8", timeout: 5000 },
);
const reserved = control.stdout
  .split("\n")
  .filter((line) => /^p\d+$/u.test(line))
  .map((line) => Number(line.slice(1)));
const home = execFileSync(
  process.execPath,
  ["-p", "require('node:os').userInfo().homedir"],
  { encoding: "utf8", timeout: 1000 },
).trim();
let futureHomeAbsent = false;
try {
  lstatSync(join(home, ".todo"));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code === "ENOENT")
    futureHomeAbsent = true;
  else throw error;
}
const fronts = rows.filter((row) => row.kind === "quiet");
const frontmostUnchanged =
  fronts.length >= 2 &&
  fronts.every(
    (row) => row.id === fronts[0]?.id && row.info === fronts[0]?.info,
  );
const snapshot = {
  run,
  groups,
  survivors,
  roots,
  existing,
  listeners,
  // Nothing at all may listen on 14310 once the arm's control lease is closed.
  reserved,
  futureHomeAbsent,
  watch: rows.find((row) => row.kind === "keychain-watch"),
  frontmostUnchanged,
};
writeFileSync(
  join(evidence, `${run}-census.json`),
  `${JSON.stringify(snapshot, null, 2)}\n`,
);
assert.deepEqual(survivors, []);
assert.deepEqual(existing, []);
assert.deepEqual(reserved, []);
assert.equal(futureHomeAbsent, true);
assert.equal(frontmostUnchanged, true);
for (const result of listeners)
  assert.deepEqual(result, {
    port: result.port,
    status: 1,
    stdout: "",
    stderr: "",
  });
console.log(JSON.stringify(snapshot));
