import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeSync } from "node:fs";

const [database, action, release, mutation] = process.argv.slice(2);
assert(database && release);
const releaseFile = release;

function pause(marker: string) {
  writeSync(1, `${marker}\n`);
  const deadline = performance.now() + 8_000;
  while (!existsSync(releaseFile)) {
    assert(performance.now() < deadline, "fixture checkpoint expired");
    Bun.sleepSync(5);
  }
}

const hook = "globalThis[Symbol.for('todo.session-file.proof')]";
Object.defineProperty(globalThis, Symbol.for("todo.session-file.proof"), {
  value: {
    beforeUnlink: () => pause("compared"),
    contended: () => writeSync(1, "contended\n"),
  },
});

Bun.plugin({
  name: "session-file checkpoints",
  setup(builder) {
    if (action === "pause-remove" || action === "fail-save") {
      builder.onLoad({ filter: /\/session-files\.ts$/u }, ({ path }) => {
        const source = readFileSync(path, "utf8");
        const [call, replacement] =
          action === "pause-remove"
            ? [
                "unlinkSync(path);",
                `{ ${hook}.beforeUnlink(); unlinkSync(path); }`,
              ]
            : [
                "renameSync(temporary, path);",
                'throw new Error("fixture rename failed");',
              ];
        assert.equal(source.split(call).length, 2);
        return { contents: source.replace(call, replacement), loader: "ts" };
      });
    }

    if (action === "save" || action === mutation) {
      builder.onLoad({ filter: /\/session-file-lock\.ts$/u }, ({ path }) => {
        const source = readFileSync(path, "utf8");
        if (action === mutation) {
          const acquire = "  const { flock }";
          assert.equal(source.split(acquire).length, 2);
          const contents = source.replace(
            acquire,
            `  return mutate();\n${acquire}`,
          );
          const sha256 = createHash("sha256").update(contents).digest("hex");
          writeSync(1, `${JSON.stringify({ bypass: action, sha256 })}\n`);
          return { contents, loader: "ts" };
        }
        const delay = "Bun.sleepSync(10);";
        assert.equal(source.split(delay).length, 2);
        return {
          contents: source.replace(delay, `${hook}.contended(); ${delay}`),
          loader: "ts",
        };
      });
    }
  },
});

const { sessionFile } = await import("../../src/session-files.ts");
const file = sessionFile(database, { profile: "default" });
switch (action) {
  case "seed":
    file.save("inert-older-session");
    break;
  case "save":
    file.save("inert-newer-session");
    writeSync(1, "saved\n");
    break;
  case "fail-save":
    assert.throws(
      () => file.save("inert-newer-session"),
      /fixture rename failed/u,
    );
    assert.equal(file.read(), "inert-older-session");
    pause("rename-rejected");
    break;
  case "pause-remove":
  case "remove":
    file.remove("inert-older-session");
    writeSync(1, "removed\n");
    break;
  case "read":
    writeSync(1, file.read() === "inert-newer-session" ? "newer\n" : "older\n");
    break;
  default:
    throw new Error("unexpected fixture action");
}
