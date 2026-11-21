import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { join, resolve } from "node:path";
import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  type ProvisioningReply,
  ProvisioningRequest,
  provisioningSocketPath,
} from "@todo/contract/provisioning";
import {
  proveIsolation,
  sandboxExec,
} from "../../../../harness/src/isolation.ts";
import { runGroup } from "../../../../harness/src/process-group.ts";
import { withScratch } from "../../../../harness/src/scratch.ts";

const executable = resolve(process.argv[2] ?? ".scratch/bin/todo");
type Reply = ProvisioningReply | "disconnect";
const cases = [
  [
    { kind: "refused", code: "invalid_profile", reason: "empty" },
    2,
    "invalid_args",
    "--profile must name a Profile",
  ],
  [
    { kind: "refused", code: "invalid_profile", reason: "too_long" },
    2,
    "invalid_args",
    "Profile names have at most 200 characters.",
  ],
  [
    { kind: "refused", code: "invalid_passphrase" },
    3,
    "auth_required",
    "invalid or expired session",
  ],
  [
    { kind: "refused", code: "owner_exists" },
    3,
    "auth_required",
    "invalid or expired session",
  ],
  [
    { kind: "refused", code: "invalid_request" },
    1,
    "invalid_response",
    "The Todo server refused a malformed provisioning request.",
  ],
  [
    { kind: "refused", code: "storage_failed" },
    1,
    "runtime",
    "The Todo server could not store the provisioning change.",
  ],
  [
    { kind: "refused", code: "busy" },
    1,
    "runtime",
    "Another Todo provisioning request is in progress.",
  ],
  [
    "disconnect",
    1,
    "write_outcome_unknown",
    "The server may have applied this command. Inspect History before retrying.",
  ],
] satisfies [Reply, number, string, string][];
const meanings = new Map([
  [1, "runtime failure"],
  [2, "validation or usage"],
  [3, "not found or auth missing"],
]);

await withScratch("m41-control", async (root, env) => {
  const sandbox = await proveIsolation(root, env, console.log);
  for (const [answer, exit, code, message] of cases)
    await check(answer, exit, code, message, 1);
  await check(
    "disconnect",
    1,
    "incompatible_contract",
    "Todo contract major mismatch: client expects 1, server reports 9.",
    9,
  );
  await check(
    {
      kind: "initialized",
      operation_position: { generation: "fixture-restored", seq: 37 },
    },
    0,
    "",
    "",
    1,
  );
  await check({ kind: "initialized" }, 0, "", "", 1);

  async function check(
    answer: Reply,
    exit: number,
    code: string,
    message: string,
    major: number,
  ) {
    await withScratch("m41", async (root, env) => {
      const directory = join(env.HOME, ".todo");
      await mkdir(directory, { mode: 0o700 });
      const database = join(directory, "a.db");
      let httpRequests = 0;
      const build = "dev";
      const http = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(request) {
          httpRequests++;
          assert.equal(new URL(request.url).pathname, "/health");
          assert.match(
            request.headers.get("X-Todo-Trace") ?? "",
            /^[a-f0-9-]{36}$/u,
          );
          return Response.json(
            {
              service: "todo-server",
              build,
              contract_major: 1,
              contract: "fixture",
            },
            { headers: { "X-Todo-Contract-Major": "1" } },
          );
        },
      });
      assert(http.port && ![4310, 4311, 14310].includes(http.port));
      const endpoint = {
        kind: "endpoint",
        build,
        contract_major: major,
        port: http.port,
      } as const;
      const requests: string[] = [];
      const connections = new Set<Socket>();
      const socket = createServer({ allowHalfOpen: true }, (connection) => {
        connections.add(connection);
        connection.once("close", () => connections.delete(connection));
        const bytes: Buffer[] = [];
        connection.on("data", (chunk: Buffer) => bytes.push(chunk));
        connection.on("end", () => {
          const frame = Buffer.concat(bytes);
          const request = decodeProvisioningFrame(ProvisioningRequest, frame);
          requests.push(request.kind);
          if (request.kind === "init") {
            assert.equal(request.profile, "café");
            assert.notEqual(
              request.profile.length,
              Buffer.byteLength(request.profile),
            );
          }
          const reply = request.kind === "endpoint" ? endpoint : answer;
          if (reply === "disconnect") connection.destroy();
          else connection.end(encodeProvisioningFrame(reply));
        });
      });
      try {
        await new Promise<void>((done, reject) => {
          socket.once("error", reject);
          socket.listen(provisioningSocketPath(database), done);
        });
        const result = await runGroup(
          [
            sandboxExec,
            "-f",
            sandbox,
            executable,
            "init",
            "--profile",
            "café",
            "--format",
            "json",
          ],
          {
            cwd: root,
            env: { ...env, TODO_DB: database, TODO_PORT: "0" },
            timeoutMs: 10_000,
          },
        );
        assert.equal(result.exitCode, exit, result.stdout);
        const { generated_at, ...output } = JSON.parse(result.stdout);
        assert.match(generated_at, /^\d{4}-\d\d-\d\dT/u);
        if (typeof answer !== "string" && answer.kind === "initialized") {
          const { operation_position } = answer;
          assert.deepEqual(output, {
            status: "initialized",
            ...(operation_position && { operation_position }),
          });
        } else {
          assert.deepEqual(output, {
            code,
            message,
            exit_code: exit,
            exit_meaning: meanings.get(exit),
          });
        }
        assert.deepEqual(
          requests,
          major === 9 ? ["endpoint"] : ["endpoint", "init"],
        );
        assert.equal(httpRequests, major === 9 ? 0 : 1);
        console.log(JSON.stringify({ output, httpRequests, requests }));
      } finally {
        for (const connection of connections) connection.destroy();
        await new Promise<void>((done) => socket.close(() => done()));
        await http.stop(true);
      }
    });
  }
});
