import { randomBytes } from "node:crypto";
import { channel } from "node:diagnostics_channel";
import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { createLocalClient } from "@todo/client-core";
import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  ProvisioningRequest,
  provisioningPipeName,
  provisioningSocketPath,
} from "@todo/contract/provisioning";
import { withScratch } from "../../../harness/src/scratch.ts";
import { cliTrace } from "../src/trace.ts";
import { unixExchange } from "../src/unix-exchange.ts";

const windows = process.platform === "win32";

it.each(["initialized", "lost"] as const)(
  "sends the full Unicode frame before half-close and handles a %s reply",
  async (reply) => {
    await withScratch("m41x", async (_root, env) => {
      const databasePath = join(env.HOME, "test.db");
      const pipe = provisioningPipeName(randomBytes(16).toString("hex"));
      const wire = Promise.withResolvers<Buffer>();
      const server = createServer({ allowHalfOpen: true }, (socket) => {
        const data: Buffer[] = [];
        const answer = () => {
          wire.resolve(Buffer.concat(data));
          if (reply === "lost") socket.destroy();
          else socket.end(encodeProvisioningFrame({ kind: "initialized" }));
        };
        socket.on("data", (chunk: Buffer) => {
          data.push(chunk);
          // A Windows pipe has no half-close: the frame's own length ends it.
          const all = Buffer.concat(data);
          if (windows && all.length === 4 + all.readUInt32BE()) answer();
        });
        if (!windows) socket.on("end", answer);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          server.once("error", reject);
          server.listen(
            windows ? pipe : provisioningSocketPath(databasePath),
            resolve,
          );
        });
        if (windows) writeFileSync(provisioningSocketPath(databasePath), pipe);
        const local = createLocalClient({
          databasePath,
          platform: "macos",
          exchange: unixExchange,
        });
        const result = local.initialize(
          { profile: "café" },
          { signal: AbortSignal.timeout(2000) },
        );
        if (reply === "lost") {
          await expect(result).rejects.toMatchObject({
            code: "write_outcome_unknown",
            exitCode: 1,
          });
        } else await expect(result).resolves.toEqual({ kind: "initialized" });
        const bytes = await wire.promise;
        expect(bytes.length).toBe(37);
        expect(bytes.readUInt32BE()).toBe(33);
        expect(decodeProvisioningFrame(ProvisioningRequest, bytes)).toEqual({
          kind: "init",
          profile: "café",
        });
      } finally {
        await new Promise<void>((done) => server.close(() => done()));
      }
    });
  },
);

it("publishes completed command and output Spans with the same Trace", () => {
  const observations: unknown[] = [];
  const target = channel("todo.cli.span");
  const record = (value: unknown) => observations.push(value);
  target.subscribe(record);
  try {
    const trace = cliTrace();
    const request = trace.request();
    const finish = trace.start("command");
    trace.start("stdout")("completed");
    finish("completed");
    for (const [index, stage] of ["stdout", "command"].entries())
      expect(observations[index]).toMatchObject({
        span: {
          stage,
          outcome: "completed",
          start_ms: expect.any(Number),
          duration_ms: expect.any(Number),
        },
        trace: {
          trace_id: request.trace.trace_id,
          action_id: request.trace.action_id,
        },
      });
  } finally {
    target.unsubscribe(record);
  }
});
