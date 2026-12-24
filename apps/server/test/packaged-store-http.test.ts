import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const witness = process.env.TODO_HTTP_TEST_WITNESS ?? "";

function runWitness(
  home: string,
  mode: "rules" | "seed",
  database: string,
  secret = "",
) {
  const cwd = join(home, "elsewhere");
  const tmp = join(home, "tmp");
  for (const dir of [cwd, tmp])
    mkdirSync(dir, { mode: 0o700, recursive: true });
  const run = spawnSync(witness, [mode, database], {
    cwd,
    env: { HOME: home, USERPROFILE: home, TMPDIR: tmp, PATH: process.env.PATH },
    input: secret,
    encoding: "utf8",
    timeout: 50000,
  });
  expect(run.error).toBeUndefined();
  expect(run.signal).toBeNull();
  expect(run.stderr).toBe("");
  expect(run.status).toBe(0);
  return JSON.parse(run.stdout);
}

describe.skipIf(!binary || !witness)("packaged Store witnesses", () => {
  it("reaches rare errors through real typed operations with the registered production router", {
    timeout: 60000,
  }, () => {
    const scratch = createScratchDirectory("m27-rules-");
    try {
      expect(
        runWitness(
          scratch.path,
          "rules",
          join(scratch.path, "private", "d"),
          randomBytes(24).toString("base64url"),
        ),
      ).toEqual({
        registered: 56,
        create_conflict: 409,
        create_series_conflict: 409,
        create_cycle: 422,
        delete_validation: "typed-refusal",
        persistence: "rolled-back",
        generation: "post-wake-refused",
        authority: "post-wake-expired",
      });
    } finally {
      scratch.remove();
    }
  });

  it("distinguishes absent and deleted Profiles in every read and rolls back a failed production write", {
    timeout: 30000,
  }, async () => {
    const scratch = createScratchDirectory("m27-tomb-");
    const database = join(scratch.path, ".todo", "todo.db");
    const socket = `${database}.sock`;
    const secret = randomBytes(24).toString("base64url");
    const original = launchServer(binary, scratch.path);
    let restarted: ReturnType<typeof launchServer> | undefined;
    try {
      const ready = await original.ready;
      expect(
        await provision(socket, {
          kind: "init",
          profile: "deleted",
          passphrase: secret,
        }),
      ).toEqual({
        kind: "initialized",
        operation_position: { generation: "initial", seq: 1 },
      });
      expect(
        await provision(socket, { kind: "init", profile: "work" }),
      ).toEqual({ kind: "initialized" });
      const http = caller(ready.port);
      await http.login(secret);
      const scoped = await http.token("revoked", "deleted", "read-only");
      const otherScope = await http.token("out-of-scope", "work", "read-only");
      const task = await http.write("POST", "/profiles/work/tasks", {
        title: "Original",
      });
      const target = `/profiles/work/tasks/${task.id}`;
      await original.stop();
      expect(runWitness(scratch.path, "seed", database)).toEqual({
        seed: "committed-deletion-and-projection-fault",
      });

      restarted = launchServer(binary, scratch.path);
      const resumed = caller((await restarted.ready).port);
      await resumed.login(secret);
      const suffixes = ["", "/a-task", "/a-task/history"] as const;
      for (const suffix of suffixes) {
        const missing = suffix === "/a-task";
        expect(
          (
            await resumed.call(
              "GET",
              `/profiles/absent/tasks${suffix}`,
              missing ? 404 : 200,
            )
          ).body,
        ).toEqual(
          missing
            ? {
                _tag: "NotFound",
                message: "Task not found",
                exit_code: 3,
                exit_meaning: "not found or auth missing",
              }
            : [],
        );
        expect(
          (await resumed.call("GET", `/profiles/deleted/tasks${suffix}`, 404))
            .body,
        ).toEqual({
          code: "not_found",
          message: "Profile not found; choose a Profile from GET /profiles",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
          generated_at: expect.any(String),
        });
        expect(
          (
            await resumed.call("GET", `/profiles/deleted/tasks${suffix}`, 401, {
              authorization: scoped.credential,
            })
          ).body,
        ).toMatchObject({ _tag: "Unauthorized", message: "revoked" });
        expect(
          (
            await resumed.call("GET", `/profiles/deleted/tasks${suffix}`, 403, {
              authorization: otherScope.credential,
            })
          ).body,
        ).toMatchObject({ _tag: "Forbidden", message: "profile_scope" });
      }

      for (const suffix of ["projects", "tags", "catalog", "views/today"]) {
        const path = `/profiles/deleted/${suffix}`;
        expect((await resumed.call("GET", path, 404)).body).toEqual({
          code: "not_found",
          message: "Profile not found; choose a Profile from GET /profiles",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
          generated_at: expect.any(String),
        });
        for (const [status, authorization, tag, message] of [
          [401, scoped.credential, "Unauthorized", "revoked"],
          [403, otherScope.credential, "Forbidden", "profile_scope"],
        ] as const) {
          expect(
            (await resumed.call("GET", path, status, { authorization })).body,
          ).toEqual({
            _tag: tag,
            message,
            exit_code: 3,
            exit_meaning: "not found or auth missing",
          });
        }
      }

      expect(
        (
          await resumed.call("PATCH", target, 500, {
            payload: {
              from_version: 1,
              changes: { title: "Refuse in projection" },
            },
          })
        ).body,
      ).toEqual({
        _tag: "InternalError",
        message: "Storage operation failed",
        exit_code: 1,
        exit_meaning: "runtime failure",
      });
      expect((await resumed.call("GET", target, 200)).body).toMatchObject({
        title: "Original",
        version: 1,
      });
      expect(
        (await resumed.call("GET", `${target}/history`, 200)).body,
      ).toEqual([
        expect.objectContaining({
          outcome: "committed",
          to_version: 1,
          seq: task.operation_position?.seq,
        }),
      ]);
    } finally {
      try {
        await Promise.all([original.stop(), restarted?.stop()]);
      } finally {
        scratch.remove();
      }
    }
  });
});
