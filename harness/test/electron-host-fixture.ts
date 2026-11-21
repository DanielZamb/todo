import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { withScratch } from "../src/scratch.ts";

const decode = Schema.decodeUnknownSync(
  Schema.Struct({
    denied: Schema.Int,
    forwardedHostRequests: Schema.Int,
    permissionChecks: Schema.Array(Schema.Boolean),
    permissionRequests: Schema.Array(Schema.Boolean),
    systemClipboardCalls: Schema.Int,
  }),
);

export function controlledHostPolicy() {
  return withScratch("m1-7-controlled-host", async (root) => {
    const shim = fileURLToPath(
      new URL("./electron-boundary-double.mjs", import.meta.url),
    );
    const compiled = await Bun.build({
      entrypoints: [
        fileURLToPath(new URL("./electron-host-policy.mjs", import.meta.url)),
      ],
      target: "bun",
      plugins: [
        {
          name: "controlled Electron main fixture",
          setup(plugin) {
            plugin.onResolve({ filter: /^electron$/u }, () => ({ path: shim }));
          },
        },
      ],
    });
    const artifact = compiled.outputs[0];
    assert.ok(compiled.success && artifact, compiled.logs.join("\n"));
    const bytes = Buffer.from(await artifact.arrayBuffer());
    const fixture = await import(
      `data:text/javascript;base64,${bytes.toString("base64")}`
    );
    return decode(await fixture.exerciseHostPolicy(root));
  });
}
