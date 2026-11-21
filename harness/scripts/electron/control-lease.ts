import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { Schema } from "effect";
import { failAfterCleanup, withCleanup } from "../../src/cleanup-error.mjs";
import { prepareIsolation } from "../../src/isolation.ts";
import {
  type GroupEvidence,
  startGroup,
  stopGroup,
  untilAborted,
} from "../../src/process-group.ts";

export const boundary =
  "candidate 15 verification host: in-memory credential, host main";

export async function waitFor(test: () => boolean, signal: AbortSignal) {
  while (!test()) {
    signal.throwIfAborted();
    await delay(25, undefined, { signal });
  }
}

const receipt = Schema.decodeUnknownSync(
  Schema.Struct({
    boundary: Schema.Literal(boundary),
    kind: Schema.Literal("electron-main-controls"),
    pid: Schema.Int,
    controls: Schema.String,
  }),
);

export async function openControlLease(
  root: string,
  env: Record<string, string>,
  evidence?: GroupEvidence,
  mode: "outside-cli" | "outside-electron" = "outside-electron",
) {
  const { profile, command } = await prepareIsolation(root, env, mode);
  const lease = startGroup(command, { cwd: root, env, streamStdin: true });
  const configuration = () =>
    lease.stdout
      .split("\n")
      .find((line) => line.startsWith('{"command":') && line.endsWith("}"));
  let closed: ReturnType<typeof finish> | undefined;
  async function finish() {
    return withCleanup(
      async () => {
        lease.stdinStream?.end();
        const status = await untilAborted(
          AbortSignal.timeout(5000),
          () => lease.exited,
        );
        assert.equal(status.exitCode, 0, lease.stderr);
        if (mode === "outside-electron")
          assert.ok(
            lease.stdout.includes(
              "outside: future Todo HOME absent after controls",
            ),
          );
        return { status, stdout: lease.stdout, stderr: lease.stderr };
      },
      () => stopGroup(lease.pgid, evidence),
    );
  }
  const close = () => (closed ??= finish());
  try {
    await waitFor(
      () => configuration() !== undefined || !lease.running,
      AbortSignal.timeout(25_000),
    );
    const config = configuration();
    if (!config) throw new Error(`Control lease failed: ${lease.stderr}`);
    return {
      profile,
      config,
      close,
      async releaseAfter(
        observation: () => string,
        alive: () => boolean,
        signal: AbortSignal,
      ) {
        const control = () =>
          observation()
            .split("\n")
            .find(
              (line) =>
                line.includes('"kind":"electron-main-controls"') &&
                line.endsWith("}"),
            );
        await waitFor(() => control() !== undefined || !alive(), signal);
        const line = control();
        if (!line)
          throw new Error(
            "Electron exited before its isolation controls completed",
          );
        receipt(JSON.parse(line));
        return close();
      },
    };
  } catch (error) {
    return failAfterCleanup(error, close);
  }
}
