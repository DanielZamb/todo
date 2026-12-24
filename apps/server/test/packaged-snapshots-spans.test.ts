import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { DiagnosticEvent } from "@todo/profiler";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const recorder = process.env.TODO_HTTP_TEST_RECORDER ?? "";
const pages = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ events: Schema.Array(DiagnosticEvent) })),
);
const request = (n: number) =>
  `4b64a0ee-5c1a-4c7e-8d11-5f1a6a000${String(n).padStart(3, "0")}`;

it.skipIf(!binary || !recorder)(
  "records each Snapshot route under the snapshots operation as completed, refused or failed",
  { timeout: 30000 },
  async () => {
    const home = createScratchDirectory("m64-span-");
    const server = launchServer(binary, home.path);
    const passphrase = randomBytes(24).toString("base64url");
    try {
      const db = join(home.path, ".todo", "todo.db");
      const snapshots = join(home.path, ".todo", "snapshots");
      const http = caller((await server.ready).port);
      await provision(`${db}.sock`, {
        kind: "init",
        profile: "default",
        passphrase,
      });
      await http.login(passphrase);
      const writer = await http.token("writer", null, "read-write");
      const asked = (n: number) => ({ "X-Todo-Request": request(n) });
      const created = (
        await http.call("POST", "/snapshots", 200, {
          payload: { reason: "span" },
          headers: asked(1),
        })
      ).body as { id: string };
      await http.call("GET", "/snapshots", 200, { headers: asked(2) });
      await http.call("GET", `/snapshots/${created.id}`, 200, {
        headers: asked(3),
      });
      await http.call("POST", `/snapshots/${created.id}/restore`, 200, {
        payload: { dry_run: true },
        headers: asked(4),
      });
      await http.call("POST", "/snapshots/prune", 200, {
        payload: { dry_run: true },
        headers: asked(5),
      });
      await http.call("GET", "/snapshots", 403, {
        authorization: writer.credential,
        headers: asked(6),
      });
      await http.call(
        "GET",
        "/snapshots/00000000-0000-4000-8000-000000000000",
        404,
        { headers: asked(7) },
      );
      await http.call("POST", "/snapshots", 422, {
        payload: { reason: " " },
        headers: asked(8),
      });
      // A real fault: the directory cannot be written.
      chmodSync(snapshots, 0o500);
      try {
        expect(
          (
            await http.call("POST", "/snapshots", 500, {
              payload: { reason: "blocked" },
              headers: asked(9),
            })
          ).body,
        ).toEqual({
          _tag: "InternalError",
          message: "Snapshot operation failed",
          exit_code: 1,
          exit_meaning: "runtime failure",
        });
      } finally {
        chmodSync(snapshots, 0o700);
      }
      await http.call("POST", "/snapshots", 200, {
        payload: { reason: "after the fault" },
        headers: asked(10),
      });
      expect((await server.stop()).stderr).toBe("");
      const run = spawnSync(recorder, ["read"], {
        cwd: join(home.path, "elsewhere"),
        env: {
          PATH: process.env.PATH,
          HOME: home.path,
          USERPROFILE: home.path,
          TMPDIR: join(home.path, "tmp"),
        },
        encoding: "utf8",
        timeout: 9000,
      });
      expect(run.status).toBe(0);
      const finished = pages(JSON.parse(run.stdout))
        .flatMap(({ events }) => events)
        .filter((event) => event.name === "span.finished");
      const stages = (n: number) =>
        finished
          .filter((event) => event.request_id === request(n))
          .map((event) => [
            event.stage,
            event.metadata && "operation" in event.metadata
              ? event.metadata.operation
              : undefined,
            event.outcome,
          ]);
      const handler = (n: number) =>
        stages(n).filter(([stage]) => stage === "handler");
      for (const [n, outcome] of [
        [1, "completed"],
        [2, "completed"],
        [3, "completed"],
        [4, "completed"],
        [5, "completed"],
        [6, "refused"],
        [7, "refused"],
        [8, "refused"],
        [9, "failed"],
        [10, "completed"],
      ] as const)
        expect(handler(n), `request ${n}`).toEqual([
          ["handler", "snapshots", outcome],
        ]);
      // The refused request was authenticated and refused there; the Owner's were verified.
      expect(stages(6).filter(([stage]) => stage === "authentication")).toEqual(
        [["authentication", "snapshots", "refused"]],
      );
      expect(stages(2).filter(([stage]) => stage === "authentication")).toEqual(
        [["authentication", "snapshots", "completed"]],
      );
      // Every successful body is encoded; the Snapshot copy is measured by the WAL phases.
      for (const n of [1, 2, 3, 4, 5])
        expect(
          stages(n).filter(([stage]) => stage === "encoding"),
          `encoding ${n}`,
        ).toEqual([["encoding", "snapshots", "completed"]]);
      expect(stages(1).map(([stage]) => stage)).toContain("wal.queue");
      process.stdout.write(
        `${JSON.stringify(Object.fromEntries([1, 2, 6, 9].map((n) => [n, stages(n)])))}\n`,
      );
    } finally {
      try {
        await server.stop();
      } finally {
        home.remove();
      }
    }
  },
);
