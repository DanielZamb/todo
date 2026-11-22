import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Stages the approved audit supervisor and Driver for Round 3 in a private
// directory, as Round 2 did, with the Round 3 journey, a scratch clipboard digest
// and the Task readbacks. The seed adds the four Series Tasks the Round 3 brief
// asks for, on both sides; see the report for their derivation.
// Usage: node prepare.mjs <private-dir> <40-hex product commit> <before|after>
const [out, source, label] = process.argv.slice(2);
assert.ok(out && isAbsolute(out) && (statSync(out).mode & 0o077) === 0);
assert.match(source, /^[a-f\d]{40}$/u);
assert.ok(label === "before" || label === "after");
const audit = fileURLToPath(new URL("../tools/", import.meta.url));
const caller = fileURLToPath(new URL("./caller.mjs", import.meta.url));
const input = (file) => readFileSync(join(audit, file), "utf8")
  .replaceAll(/(?<=from ")\.{1,2}\/[^"\n]+(?=")/gu, (path) => resolve(audit, path));
function replaceOnce(text, anchor, replacement) {
  assert.equal(text.split(anchor).length, 2, `Unexpected audit source near ${anchor}`);
  return text.replace(anchor, () => replacement);
}
function save(name, text) {
  writeFileSync(join(out, name), text, { flag: "wx", mode: 0o600 });
}

// The five extra Series Tasks. Each starts on Wed Nov 18 at 10:00 AM, the start of
// the five locked originals, which is four days before the capture day (Sun Nov 22,
// 2026). The rules are the originals': daily, weekdays, the 31st, the last Friday, plus one custom COUNT rule.
// The weekly original (MO,WE,FR) is made in the Create Series journey, not seeded.
const extraSeries = [
  ["Daily standup notes", "FREQ=DAILY"],
  ["Weekday inbox sweep", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"],
  ["Month-end close", "FREQ=MONTHLY;BYMONTHDAY=31"],
  ["Last Friday retro", "FREQ=MONTHLY;BYDAY=-1FR"],
  // A rule the presets cannot write (COUNT), for the read-only custom state.
  ["Trial run", "FREQ=DAILY;COUNT=5"],
];
const fixture = JSON.parse(readFileSync(join(audit, "fixture.json"), "utf8"));
for (const [title, series] of extraSeries)
  fixture.tasks.push({ title, project: "Launch", priority: "P3", energy: 2, estimate: 15, scheduled: [-4, "10:00"], series, extra: true });
save("fixture.json", `${JSON.stringify(fixture, null, 2)}\n`);
const outFixture = join(out, "fixture.json");

let seed = input("seed.mjs").replaceAll(JSON.stringify(join(audit, "fixture.json")), JSON.stringify(outFixture));
seed = replaceOnce(seed, "    if (entry.series) assert.equal(task.occurrence?.date?.date ?? task.occurrence?.date, onDay(day, 1));",
  "    if (entry.series && !entry.extra) assert.equal(task.occurrence?.date?.date ?? task.occurrence?.date, onDay(day, 1));\n    if (entry.extra) assert.ok(task.occurrence, `Series Task has an Occurrence: ${entry.title}`);");
// An extra Series Task is created with DTSTART on Wed Nov 18 at 10:00, but the Task's own
// scheduled_at is the first Occurrence at or after DTSTART, in whole seconds (createSeries
// normalises ...:00.000Z to ...:00Z): the 31st reads back as Dec 31 and the last Friday as
// Nov 27. The readback checks the kind, the zone, the same time of day and "not before DTSTART".
seed = replaceOnce(seed, "    assert.deepEqual(task.scheduled_at, expected.scheduled_at ?? null);",
  `    if (entry.extra) {
      const dtstart = expected.scheduled_at.utc.replace(".000Z", "Z");
      assert.equal(task.scheduled_at.kind, "instant");
      assert.equal(task.scheduled_at.time_zone, expected.scheduled_at.time_zone);
      assert.ok(task.scheduled_at.utc >= dtstart, \`Occurrence is not before DTSTART: \${task.scheduled_at.utc}\`);
      assert.equal(task.scheduled_at.utc.slice(10), dtstart.slice(10));
    } else assert.deepEqual(task.scheduled_at, expected.scheduled_at ?? null);`);
seed = replaceOnce(seed, "  return {\n    publicState: {", `  return {
    async taskFields() {
      const target = taskPath(ids.get(fixture.conflict.task));
      const task = await call(target);
      return { id: task.id, version: version(task), title: task.title, description: task.description,
        priority: task.priority, energy: task.energy };
    },
    async taskByTitle(title) {
      const rows = await call(\`\${path}/tasks\`);
      const row = rows.find((entry) => entry.title === title);
      return row ? await call(taskPath(row.id)) : null;
    },
    async titles() {
      return (await call(\`\${path}/tasks\`)).map(({ title }) => title).sort();
    },
    async history(id) {
      return await call(\`\${taskPath(id)}/history\`);
    },
    async showTask(id) {
      return await call(taskPath(id));
    },
    async tasksNamed(title) {
      const rows = (await call(\`\${path}/tasks\`)).filter((row) => row.title === title);
      return await Promise.all(rows.map((row) => call(taskPath(row.id))));
    },
    async patchTask(title, changes) {
      const row = (await call(\`\${path}/tasks\`)).find((entry) => entry.title === title);
      const base = await call(taskPath(row.id));
      return await call(taskPath(row.id), "PATCH", { from_version: version(base), changes });
    },
    publicState: {`);
save("seed.mjs", seed);

const drive = input("drive.mjs").replaceAll(JSON.stringify(join(audit, "fixture.json")), JSON.stringify(outFixture));
const withSeed = replaceOnce(drive, JSON.stringify(join(audit, "seed.mjs")), JSON.stringify(join(out, "seed.mjs")));
const withCopy = replaceOnce(withSeed, "const main = new Set();", "const main = new Set();\nconst copies = [];");
const withRecord = replaceOnce(withCopy, "main.add(record.kind);", `main.add(record.kind);
  if (record.kind === "scratch-clipboard") copies.push(record.sha256);`);
const withJourney = replaceOnce(withRecord, '  if (scene === "planning") {', `  if (/^round3/u.test(scene)) {
    await captureRoundThree({ side: ${JSON.stringify(label)}, compact, theme, page, signal, session, evaluate, find, click, fill, pause, preferences, report, selectorNode, shot, clipboard: () => copies, scene });
    return;
  }
  if (scene === "planning") {`);
save("drive.mjs", `import { captureRoundThree } from ${JSON.stringify(caller)};\n${withJourney}`);

const runner = input("run.ts");
const withSource = replaceOnce(runner, "166e900ae7624f2c4c62d16f265e3cf2f9588323", source);
const withRange = replaceOnce(withSource, "conflict|series|planning|secondary|history-state", "conflict|series|planning|secondary|history-state|round3(?:-smoke|-frames|-create|-save|-skip|-conflict|-editorconflict)?");
save("run.ts", replaceOnce(withRange,
  'const {BrowserWindow} = require("electron");',
  `const {app, BrowserWindow} = require("electron");
const {createHash} = require("node:crypto");
app.on("web-contents-created", (_event, contents) => {
  const handle = contents.ipc.handle.bind(contents.ipc);
  contents.ipc.handle = (name, callback) => handle(name, name === "todo:clipboard:copy" ? async (event, value) => {
    const result = await callback(event, value);
    console.log(JSON.stringify({kind:"scratch-clipboard", sha256:createHash("sha256").update(value).digest("hex")}));
    return result;
  } : callback);
});`));
