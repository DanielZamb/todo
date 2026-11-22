import assert from "node:assert/strict";
import { copyFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Stages the approved audit supervisor and Driver for Round 2 in a private
// directory, like Round 1, and adds the Round 2 journey, a scratch clipboard
// digest, the Task field readback and the Interaction observer.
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

const seed = replaceOnce(input("seed.mjs"), "  return {\n    publicState: {", `  return {
    async taskFields() {
      const target = taskPath(ids.get(fixture.conflict.task));
      const task = await call(target);
      return { id: task.id, version: version(task), title: task.title, description: task.description,
        priority: task.priority, energy: task.energy };
    },
    publicState: {`);
save("seed.mjs", seed);
const drive = replaceOnce(input("drive.mjs"), JSON.stringify(join(audit, "seed.mjs")), JSON.stringify(join(out, "seed.mjs")));
const withCopy = replaceOnce(drive, "const main = new Set();", "const main = new Set();\nconst copies = [];");
const withRecord = replaceOnce(withCopy, "main.add(record.kind);", `main.add(record.kind);
  if (record.kind === "scratch-clipboard") copies.push(record.sha256);`);
const withJourney = replaceOnce(withRecord, '  if (scene === "planning") {', `  if (scene === "round2" || scene === "round2-smoke") {
    await captureRoundTwo({ side: ${JSON.stringify(label)}, compact, theme, page, signal, session, evaluate, find, click, fill, pause, preferences, report, selectorNode, shot, clipboard: () => copies, smoke: scene === "round2-smoke" });
    return;
  }
  if (scene === "planning") {`);
save("drive.mjs", `import { captureRoundTwo } from ${JSON.stringify(caller)};\n${withJourney}`);

const runner = input("run.ts");
const withSource = replaceOnce(runner, "166e900ae7624f2c4c62d16f265e3cf2f9588323", source);
const withRange = replaceOnce(withSource, "conflict|series|planning|secondary|history-state", "conflict|series|planning|secondary|history-state|round2(?:-smoke)?");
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
copyFileSync(join(audit, "fixture.json"), join(out, "fixture.json"));
