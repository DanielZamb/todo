// One protocol suite exercises the same compiled entry and independent HTTP caller.
import { randomBytes } from "node:crypto";
import { chmodSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { OpLogEntry } from "@todo/domain/history";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { discoverHttp, provision } from "./fixtures/discover-http.ts";
import { caller, largeRequest } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const initial = "initial";
const tasks = "/profiles/work/tasks";
const history = Schema.decodeUnknownSync(Schema.Array(OpLogEntry));
const unauthorized = (message: string) => ({
  _tag: "Unauthorized",
  message,
  exit_code: 3,
  exit_meaning: "not found or auth missing",
});
const forbidden = (message: string) => ({
  ...unauthorized(message),
  _tag: "Forbidden",
});
const badRequest = (kind: string) => ({
  _tag: "BadRequest",
  message: `Invalid request ${kind}; check the endpoint schema and retry.`,
  exit_code: 2,
  exit_meaning: "validation or usage",
});
const invalidTask = (message: string) => ({
  ...badRequest("payload"),
  _tag: "InvalidTask",
  message,
});
const internal = {
  _tag: "InternalError",
  message: "Storage operation failed",
  exit_code: 1,
  exit_meaning: "runtime failure",
};

describe.skipIf(!binary)("real packaged HTTP", () => {
  it("returns an empty 413 before any upload for declared oversize", {
    timeout: 15000,
  }, async () => {
    const home = createScratchDirectory("p2-413-");
    const server = launchServer(binary, home.path);
    try {
      const { port } = await server.ready;
      expect(await largeRequest(port, 29_360_129, "headers-only")).toEqual({
        status: 413,
        major: "1",
        bytes: 0,
      });
    } finally {
      try {
        await server.stop();
      } finally {
        home.remove();
      }
    }
  });

  it("uses the provisioned Store for all thirteen operations and exposes raw History", {
    timeout: 35000,
  }, async () => {
    const home = createScratchDirectory("m27-http-");
    const server = launchServer(binary, home.path);
    const secret = randomBytes(24).toString("base64url");
    try {
      const ready = await server.ready;
      const socket = join(home.path, ".todo", "todo.db.sock");
      const { endpoint } = await discoverHttp(socket);
      expect(endpoint).toEqual({
        kind: "endpoint",
        build: ready.build,
        port: ready.port,
        contract_major: 1,
      });
      const http = caller(endpoint.port);
      await http.health(ready.build);
      for (const [method, route] of [
        ["GET", "/health?extra=1"],
        ["POST", "/auth/sessions?extra=1"],
      ] as const) {
        expect((await http.call(method, route, 400)).body).toEqual({
          code: "invalid_query",
          message: "Unknown query parameter: extra",
          generated_at: expect.any(String),
          exit_code: 2,
          exit_meaning: "validation or usage",
        });
      }
      expect(
        (await http.call("GET", `${tasks}?ready=false`, 400)).body,
      ).toEqual({
        code: "invalid_args",
        generated_at: expect.any(String),
        message:
          "ready accepts true only. Use --blocked or --status for another set of Tasks.",
      });
      expect((await http.call("GET", `${tasks}?tag=%20`, 400)).body).toEqual({
        code: "invalid_args",
        generated_at: expect.any(String),
        exit_code: 2,
        exit_meaning: "validation or usage",
        message:
          "tag needs a name; leave the parameter out to match every Tag.",
      });
      const document = await http.call("GET", "/openapi.json", 200);
      expect(Buffer.from(document.content)).toEqual(
        readFileSync(
          new URL(import.meta.resolve("@todo/contract/openapi.json")),
        ),
      );
      expect(document.headers.get("content-type")).toBe("application/json");
      for (const dropped of [
        "/local/commands",
        "/local/nudge",
        "/local/database-proof",
      ]) {
        await http.call("GET", dropped, 404);
      }
      expect(
        await provision(socket, {
          kind: "init",
          profile: "work",
          passphrase: secret,
        }),
      ).toEqual({
        kind: "initialized",
        operation_position: { generation: "initial", seq: 1 },
      });
      expect(
        await provision(socket, {
          kind: "init",
          profile: "should-not-exist",
          passphrase: secret,
        }),
      ).toEqual({ kind: "refused", code: "owner_exists" });
      expect(
        await provision(socket, { kind: "init", profile: "foreign" }),
      ).toEqual({ kind: "initialized" });
      expect(
        (
          await http.call("POST", "/auth/sessions", 400, {
            payload: { passphrase: null },
          })
        ).body,
      ).toEqual(badRequest("payload"));
      expect(
        (
          await http.call("POST", "/auth/sessions", 401, {
            payload: { passphrase: "inert-wrong-value" },
          })
        ).body,
      ).toEqual(unauthorized("invalid_passphrase"));
      const owner = await http.login(secret);

      const token = await http.token("agent", "work", "read-only");
      expect(token.operation_position).toEqual({
        generation: initial,
        seq: expect.any(Number),
      });
      expect(token.operation_position?.seq).toBeGreaterThan(0);
      const tokens = await http.call("GET", "/auth/tokens", 200);
      expect(tokens.body).toEqual([
        expect.objectContaining({
          name: "agent",
          profile: "work",
          scope: "read-only",
        }),
      ]);
      expect(tokens.content.includes(token.credential)).toBe(false);
      expect(
        (
          await http.call("GET", "/auth/tokens", 403, {
            authorization: token.credential,
          })
        ).body,
      ).toEqual(forbidden("owner_required"));
      expect(
        (
          await http.call("POST", "/auth/tokens", 401, {
            payload: { name: "agent", profile: "work", scope: "read-only" },
          })
        ).body,
      ).toEqual(unauthorized("invalid_request"));
      expect(
        (await http.call("DELETE", "/auth/tokens/unknown", 401)).body,
      ).toEqual(unauthorized("invalid_request"));

      const first = await http.write("POST", tasks, {
        title: "Study the server",
        tag_names: ["read"],
        external_id: "unique",
      });
      const path = `${tasks}/${first.id}`;
      expect(first.version).toBe(1);
      expect(first.operation_position?.generation).toBe(initial);
      const readOnly = await http.call("GET", path, 200, {
        authorization: token.credential,
      });
      expect(readOnly.headers.has("server-timing")).toBe(false);
      expect(
        (
          await http.call("GET", "/profiles/foreign/tasks", 403, {
            authorization: token.credential,
          })
        ).body,
      ).toEqual(forbidden("profile_scope"));
      expect(
        (
          await http.call("POST", tasks, 403, {
            authorization: token.credential,
            payload: { title: "refused" },
          })
        ).body,
      ).toEqual(forbidden("write_scope"));

      const validToken = await http.token(
        "short",
        "work",
        "read-write",
        new Date(Date.now() + 800).toISOString(),
      );
      const updated = await http.write("PATCH", path, {
        from_version: 1,
        changes: { title: "Study the Todo server" },
      });
      expect(updated.version).toBe(2);
      expect(updated.operation_position?.generation).toBe(initial);
      expect(updated.operation_position?.seq).toBeGreaterThan(
        first.operation_position?.seq ?? 0,
      );
      const stale = [
        ["PATCH", path, { from_version: 1, changes: { title: "Stale" } }],
        ["POST", `${path}/transition`, { from_version: 1, action: "complete" }],
        ["DELETE", `${path}?from_version=1`],
      ] as const;
      for (const [method, path, payload] of stale) {
        const { body } = await http.call(method, path, 409, { payload });
        expect(body).toEqual({
          _tag: "Conflict",
          exit_code: 4,
          exit_meaning: "Conflict",
          latest: expect.objectContaining({
            version: 2,
            title: "Study the Todo server",
          }),
        });
        if (body && typeof body === "object" && "latest" in body)
          expect(body.latest).not.toHaveProperty("row_version");
      }
      const ownerRead = await http.call("GET", path, 200);
      expect(ownerRead.body).toEqual(expect.objectContaining({ version: 2 }));
      expect(ownerRead.headers.get("server-timing")).toMatch(
        /^todo-handler;dur=\d+(?:\.\d+)?(?:, todo-[a-z]+;dur=\d+(?:\.\d+)?)*$/u,
      );
      expect(ownerRead.headers.get("server-timing")).toContain(
        "todo-encode;dur=",
      );
      const listed = await http.call(
        "GET",
        `${tasks}?tag=READ&text=todo&ready=true`,
        200,
      );
      expect(listed.body).toEqual([
        expect.objectContaining({
          id: first.id,
          ready: true,
          search_matches: [{ field: "title", start: 10, end: 14 }],
        }),
      ]);
      const malformed = {
        from_version: 2,
        changes: { title: false, secret_sentinel: "never persisted" },
      };
      expect(
        (await http.call("PATCH", path, 400, { payload: malformed })).body,
      ).toEqual(badRequest("payload"));
      expect(
        (
          await http.call("PATCH", path, 401, {
            authorization: null,
            payload: malformed,
          })
        ).body,
      ).toEqual(unauthorized("invalid_credential"));
      expect(
        (
          await http.call(
            "DELETE",
            `${path}?from_version=2&dry_run=invalid`,
            400,
          )
        ).body,
      ).toEqual(badRequest("query"));
      const facts = history(
        (await http.call("GET", `${path}/history`, 200)).body,
      );
      expect(facts).toHaveLength(7);
      expect(facts[1]).toMatchObject({
        seq: updated.operation_position?.seq,
        from_version: 1,
        to_version: 2,
        event: {
          kind: "TaskEdited",
          after: { row_version: 2, entity_version: 1 },
        },
      });
      expect(facts[5]).toMatchObject({
        from_version: 2,
        to_version: null,
        outcome: "rejected",
        reason: "validation",
        event: {
          kind: "TaskAttemptRejected",
          task_id: first.id,
          attempted_kind: "TaskEdited",
          violations: [
            {
              code: "validation",
              field: "event",
              received: {
                task_id: first.id,
                occurred_at: expect.any(String),
                kind: "TaskEdited",
                input: { schema: "Payload" },
              },
            },
          ],
        },
      });
      expect(facts[6]).toMatchObject({
        from_version: 2,
        event: {
          attempted_kind: "TaskDeleted",
          violations: [{ received: { input: { schema: "Query" } } }],
        },
      });
      expect(JSON.stringify(facts)).not.toContain("never persisted");

      const preview = await http.write(
        "DELETE",
        `${path}?from_version=2&dry_run=true`,
      );
      expect(preview.operation_position).toBeUndefined();
      expect(preview.confirm_from_version).toBe(2);
      expect(preview.dry_run).toBe(true);
      expect(
        history((await http.call("GET", `${path}/history`, 200)).body),
      ).toHaveLength(7);
      const finished = await http.write("POST", `${path}/transition`, {
        from_version: 2,
        action: "complete",
      });
      expect({
        version: finished.version,
        status: finished.status,
        generation: finished.operation_position?.generation,
      }).toEqual({ version: 3, status: "done", generation: initial });
      const deleted = await http.write("DELETE", `${path}?from_version=3`);
      expect(deleted.version).toBe(4);
      expect(deleted.dry_run).toBe(false);
      expect(deleted.operation_position?.generation).toBe(initial);
      await http.call("GET", path, 404);
      const revoked = await http.call("DELETE", "/auth/tokens/agent", 204);
      expect(revoked.content).toBe("");
      expect(
        (
          await http.call("GET", tasks, 401, {
            authorization: token.credential,
          })
        ).body,
      ).toEqual(unauthorized("revoked"));
      // The server's cleanup job prunes a credential within a second of its
      // expiry, as candidate 15's scheduler did (M5-3; scheduler.ts:10 and
      // auth.ts:1089-1102 there): once pruned, its bearer is unknown, not
      // expired. Wait until clearly past the expiry plus the job's 1 s cap.
      await new Promise((resolve) =>
        setTimeout(
          resolve,
          Math.max(0, Date.parse(validToken.expires_at) + 1_100 - Date.now()),
        ),
      );
      expect(
        (
          await http.call("GET", tasks, 401, {
            authorization: validToken.credential,
          })
        ).body,
      ).toEqual(unauthorized("invalid_credential"));
      expect((await http.call("DELETE", "/auth/session", 204)).content).toBe(
        "",
      );
      expect(
        (await http.call("GET", tasks, 401, { authorization: owner })).body,
      ).toEqual(unauthorized("revoked"));
    } finally {
      try {
        await server.stop();
      } finally {
        home.remove();
      }
    }
  });

  it("reaches application refusals through real scoped reads, writes and the bounded body reader", {
    timeout: 35000,
  }, async () => {
    const home = createScratchDirectory("m27-errors-");
    const server = launchServer(binary, home.path);
    const secret = randomBytes(24).toString("base64url");
    try {
      const ready = await server.ready;
      const socket = join(home.path, ".todo", "todo.db.sock");
      const http = caller(ready.port);
      expect(
        await provision(socket, {
          kind: "init",
          profile: "work",
          passphrase: secret,
        }),
      ).toEqual({
        kind: "initialized",
        operation_position: { generation: "initial", seq: 1 },
      });
      expect(
        await provision(socket, { kind: "init", profile: "foreign" }),
      ).toEqual({ kind: "initialized" });
      await http.login(secret);
      const anchor = await http.write("POST", tasks, {
        title: "Anchor",
        external_id: "taken",
      });
      const foreign = await http.write("POST", "/profiles/foreign/tasks", {
        title: "Foreign",
      });
      const target = await http.write("POST", tasks, {
        title: "Dependent",
        depends_on: [anchor.id],
      });
      const path = `${tasks}/${target.id}`;
      const anchorPath = `${tasks}/${anchor.id}`;

      for (const id of [foreign.id, "12345678-1234-1234-1234-123456789abc"]) {
        for (const action of ["complete", "cancel"])
          expect(
            (
              await http.call("POST", `${tasks}/${id}/transition`, 404, {
                payload: { from_version: 1, action },
              })
            ).body,
          ).toMatchObject({
            _tag: "NotFound",
            details: { profile: { id: "work", name: "work" }, task_id: id },
          });
        const refused = history(
          (await http.call("GET", `${tasks}/${id}/history`, 200)).body,
        );
        expect(refused.map(({ outcome }) => outcome)).toEqual([
          "rejected",
          "rejected",
        ]);
        expect(
          refused.map((entry) => entry.outcome === "rejected" && entry.reason),
        ).toEqual(["profile_mismatch", "profile_mismatch"]);
      }
      expect(
        (await http.call("GET", "/profiles/never/tasks", 200)).body,
      ).toEqual([]);
      expect(
        (await http.call("GET", "/profiles/never/tasks/no-task", 404)).body,
      ).toEqual({ ...unauthorized("Task not found"), _tag: "NotFound" });
      expect(
        (await http.call("GET", "/profiles/never/tasks/no-task/history", 200))
          .body,
      ).toEqual([]);
      expect(
        (
          await http.call("POST", tasks, 422, {
            payload: { title: "Blocked by foreign", depends_on: [foreign.id] },
          })
        ).body,
      ).toMatchObject({ code: "dependency_profile_mismatch", exit_code: 2 });
      expect(
        (
          await http.call("POST", tasks, 422, {
            payload: { title: "Duplicate", external_id: "taken" },
          })
        ).body,
      ).toEqual(invalidTask("external_id_conflict"));
      expect(
        (
          await http.call("PATCH", path, 422, {
            payload: { from_version: 1, changes: { external_id: "taken" } },
          })
        ).body,
      ).toEqual(invalidTask("external_id_conflict"));
      expect(
        (
          await http.call("POST", `${path}/transition`, 422, {
            payload: { from_version: 1, action: "reopen" },
          })
        ).body,
      ).toEqual(invalidTask("validation"));
      expect(
        (
          await http.call("POST", `${path}/transition`, 422, {
            payload: { from_version: 1, action: "complete" },
          })
        ).body,
      ).toMatchObject({
        code: "blocked",
        details: {
          blockers: [expect.objectContaining({ id: anchor.id, version: 1 })],
        },
      });
      for (const [id, version] of [
        [anchor.id, 1],
        [target.id, 1],
      ] as const) {
        await http.write("POST", `${tasks}/${id}/transition`, {
          from_version: version,
          action: "complete",
        });
      }
      expect(
        (
          await http.call("POST", `${anchorPath}/transition`, 422, {
            payload: { from_version: 2, action: "reopen" },
          })
        ).body,
      ).toMatchObject({
        code: "blocks_done_task",
        details: {
          done_dependents: [
            expect.objectContaining({ id: target.id, version: 2 }),
          ],
        },
      });
      expect(
        (await http.call("DELETE", `${anchorPath}?from_version=2`, 422)).body,
      ).toMatchObject({
        code: "has_dependencies",
        details: {
          task_id: anchor.id,
          flag: "--with-dependencies",
          dependencies: [{ blocker_id: anchor.id, dependent_id: target.id }],
        },
      });
      await http.call(
        "DELETE",
        `${tasks}/${"a".repeat(257)}?from_version=1`,
        404,
      );
      for (let index = 0; index < 3; index++) {
        await http.write("POST", tasks, {
          title: "Rent future",
          description: "\uFDFA".repeat(100_000),
        });
      }
      expect(
        (await http.call("GET", `${tasks}?text=rent`, 422)).body,
      ).toMatchObject({ code: "search_too_broad", exit_code: 2 });

      const bodyLimit = 28 * 1024 * 1024;
      const backstop = 29 * 1024 * 1024;
      for (const framing of ["fixed", "chunked"] as const) {
        expect(
          await largeRequest(ready.port, bodyLimit, framing),
        ).toMatchObject({ status: 401, major: "1" });
      }
      const appRefusal = { status: 413, major: "1", bytes: 0 };
      expect(
        await largeRequest(ready.port, bodyLimit + 1, "fixed-prefix"),
      ).toEqual(appRefusal);
      expect(
        await largeRequest(ready.port, bodyLimit + 1, "chunked", {
          waitForReplyAfter: bodyLimit + 1,
        }),
      ).toEqual(appRefusal);
      expect(await largeRequest(ready.port, backstop, "fixed-prefix")).toEqual(
        appRefusal,
      );
      expect(
        await largeRequest(ready.port, backstop + 1, "headers-only"),
      ).toEqual({ status: 413, major: undefined, bytes: 0 });
      expect(
        await largeRequest(ready.port, backstop + 1, "chunked", {
          waitForReplyAfter: bodyLimit + 1024,
        }),
      ).toEqual(appRefusal);
      const signIn = {
        payload: { passphrase: "inert-wrong-value" },
        authorization: null,
      };
      const contention = await Promise.all(
        Array.from({ length: 8 }, () =>
          http.call("POST", "/auth/sessions", [401, 429], signIn),
        ),
      );
      const busy = contention.filter(({ status }) => status === 429);
      expect(busy.length).toBeGreaterThan(0);
      for (const reply of busy) {
        expect(reply.body).toEqual({
          ...unauthorized(
            "Too many sign-in attempts are in progress. Retry in a moment.",
          ),
          _tag: "TooManySignIns",
          locked_until: null,
        });
      }
      const wrongBeforeContention = 2;
      const verified = contention.length - busy.length;
      for (let wrong = wrongBeforeContention + verified; wrong < 10; wrong++) {
        expect(
          (await http.call("POST", "/auth/sessions", 401, signIn)).body,
        ).toEqual(unauthorized("invalid_passphrase"));
      }
      const lock = await http.call("POST", "/auth/sessions", 429, signIn);
      expect(lock.body).toMatchObject({
        _tag: "TooManySignIns",
        locked_until: expect.stringMatching(/^\d{4}-\d\d-\d\dT/u),
        exit_code: 3,
      });
      const directory = dirname(socket);
      chmodSync(directory, 0o600);
      try {
        for (const [method, endpoint, payload] of [
          ["POST", "/auth/sessions", { passphrase: "inert-wrong-value" }],
          ["DELETE", "/auth/session"],
          [
            "POST",
            "/auth/tokens",
            { name: "x", profile: null, scope: "read-only" },
          ],
          ["DELETE", "/auth/tokens/x"],
          ["GET", "/auth/tokens"],
          ["GET", tasks],
          ["GET", path],
          ["POST", tasks, { title: "will fail" }],
          ["PATCH", path, { from_version: 2, changes: { title: "will fail" } }],
          ["POST", `${path}/transition`, { from_version: 2, action: "reopen" }],
          ["DELETE", `${path}?from_version=2`],
          ["GET", `${path}/history`],
        ] as const) {
          expect(
            (await http.call(method, endpoint, 500, { payload })).body,
          ).toEqual(internal);
        }
      } finally {
        chmodSync(directory, 0o700);
      }
      expect((await http.call("GET", path, 200)).body).toMatchObject({
        version: 2,
        title: "Dependent",
      });
    } finally {
      try {
        await server.stop();
      } finally {
        home.remove();
      }
    }
  });
});
