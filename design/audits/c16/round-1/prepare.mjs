import assert from "node:assert/strict";
import { copyFileSync, statSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [out, source] = process.argv.slice(2);
assert.ok(out && isAbsolute(out) && (statSync(out).mode & 0o077) === 0);
assert.match(source, /^[a-f\d]{40}$/u);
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
    async defaultTaskOrder() {
      const tasks = await call(\`\${path}/tasks\`);
      return tasks.map(({ id, title, priority }) => ({ id, title, priority }));
    },
    async planningReadback(view) {
      assert.ok(view === "today" || view === "overdue");
      const zone = encodeURIComponent(fixture.zone);
      const publicView = await call(\`\${path}/views/\${view}?time_zone=\${zone}\`);
      const catalog = await call(\`\${path}/catalog?view=\${view}&time_zone=\${zone}\`);
      return { publicView: publicView.groups, catalog: catalog.view.groups };
    },
    publicState: {`);
save("seed.mjs", seed);
const drive = replaceOnce(input("drive.mjs"), JSON.stringify(join(audit, "seed.mjs")), JSON.stringify(join(out, "seed.mjs")));
const withCopy = replaceOnce(drive, "const main = new Set();", "const main = new Set();\nconst copies = [];");
const withRecord = replaceOnce(withCopy, "main.add(record.kind);", `main.add(record.kind);
  if (record.kind === "scratch-clipboard") copies.push(record.sha256);`);
const withJourney = replaceOnce(withRecord, '  if (scene === "planning") {', `  if (scene === "round1" || scene === "round1-menu" || scene === "round1-planning") {
    await captureRoundOne({ compact, theme, page, signal, session, evaluate, find, click, fill, pause, preferences, report, selectorNode, shot, clipboard: () => copies, menuOnly: scene === "round1-menu", planningOnly: scene === "round1-planning" });
    return;
  }
  if (scene === "planning") {`);
save("drive.mjs", `import { captureRoundOne } from ${JSON.stringify(caller)};\n${withJourney}`);

const runner = input("run.ts");
const withSource = replaceOnce(runner, "166e900ae7624f2c4c62d16f265e3cf2f9588323", source);
const withRange = replaceOnce(withSource, "conflict|series|planning|secondary|history-state", "conflict|series|planning|secondary|history-state|round1(?:-menu|-planning)?");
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
