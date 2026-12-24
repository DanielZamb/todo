import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { CatalogReply, QuickAddDraft } from "@todo/contract";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const serverBinary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const controlBinary = process.env.TODO_HTTP_TEST_QUICK_ADD_STORE ?? "";
const strictDraft = Schema.decodeUnknownSync(QuickAddDraft, {
  onExcessProperty: "error",
});
const catalog = Schema.decodeUnknownSync(CatalogReply);
const route = (profile: string) => `/profiles/${profile}/quick-add/parse`;
const clock = { now: "2026-10-27T02:00:00Z", time_zone: "America/Bogota" };
const payload = { text: "Pay rent", ...clock };
const scopedDraft = {
  title: "Ship",
  due_at: { kind: "date", date: "2026-10-27" },
  scheduled_at: {
    kind: "instant",
    utc: "2026-10-30T15:00:00Z",
    time_zone: "America/Bogota",
  },
  priority: "P1",
  tags: ["launch"],
  project: "Draft Project",
};
const badRequest = {
  _tag: "BadRequest",
  message: "Invalid request payload; check the endpoint schema and retry.",
  exit_code: 2,
  exit_meaning: "validation or usage",
};
const invalidTask = (message: string) => ({
  _tag: "InvalidTask",
  message,
  exit_code: 2,
  exit_meaning: "validation or usage",
});
const accessError = (tag: "Unauthorized" | "Forbidden", message: string) => ({
  _tag: tag,
  message,
  exit_code: 3,
  exit_meaning: "not found or auth missing",
});

async function withServer(
  run: (fixture: {
    http: ReturnType<typeof caller>;
    database: string;
    home: string;
    port: number;
  }) => Promise<void>,
) {
  const home = createScratchDirectory("m53-http-");
  const server = launchServer(serverBinary, home.path);
  try {
    const { port } = await server.ready;
    const http = caller(port);
    const passphrase = randomBytes(24).toString("base64url");
    const database = join(home.path, ".todo", "todo.db");
    await provision(`${database}.sock`, {
      kind: "init",
      profile: "default",
      passphrase,
    });
    await provision(`${database}.sock`, { kind: "init", profile: "foreign" });
    await http.login(passphrase);
    await run({ http, database, home: home.path, port });
  } finally {
    try {
      expect((await server.stop()).stderr).toBe("");
    } finally {
      home.remove();
    }
  }
}

function changeScratchStore(database: string, home: string, mode: string) {
  const result = spawnSync(controlBinary, [database, mode], {
    cwd: home,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      USERPROFILE: home,
      TMPDIR: join(home, "tmp"),
    },
    encoding: "utf8",
    timeout: 8_000,
  });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
}

describe.skipIf(!serverBinary)("packaged Quick add HTTP", () => {
  it("parses for a scoped read-only Token without changing the Profile or position", {
    timeout: 15_000,
  }, async () => {
    await withServer(async ({ http }) => {
      const tasks = "/profiles/default/tasks";
      const created = await http.write("POST", tasks, {
        title: "Keep this Task",
      });
      const { credential, operation_position } = await http.token(
        "m53-reader",
        "default",
        "read-only",
      );
      const options = { authorization: credential };
      const read = async (path: string) =>
        (await http.call("GET", path, 200, options)).body;
      const catalogPath = `/profiles/default/catalog?now=${encodeURIComponent(clock.now)}&time_zone=America%2FBogota`;
      const before = await read(catalogPath);
      expect(catalog(before).position).toEqual(operation_position);
      const list = await read(tasks);
      expect(list).toMatchObject([{ id: created.id, title: "Keep this Task" }]);
      const parsed = await http.call("POST", route("default"), 200, {
        ...options,
        payload: {
          ...clock,
          text: 'Ship tomorrow scheduled:fri 10am p1 #Launch #launch @"Draft Project"',
          unrelated: true,
        },
      });
      expect(strictDraft(parsed.body)).toEqual(scopedDraft);
      expect(parsed.headers.get("content-type")).toBe("application/json");
      expect(parsed.headers.has("server-timing")).toBe(false);
      const owner = await http.call("POST", route("never-present"), 200, {
        payload,
      });
      expect(owner.body).toEqual({
        title: "Pay rent",
        due_at: null,
        scheduled_at: null,
        priority: "P3",
        tags: [],
        project: null,
      });
      expect(owner.headers.get("server-timing")).toContain("todo-domain;dur=");
      expect(
        (
          await http.call("POST", route("default"), 422, {
            ...options,
            payload: { ...clock, text: "  " },
          })
        ).body,
      ).toEqual(
        invalidTask(
          "Add a title. Dates, p1-p4, #tags and @project are not part of it.",
        ),
      );
      expect(await read(tasks)).toEqual(list);
      expect(await read("/profiles/default/projects")).toEqual([]);
      expect(await read("/profiles/default/tags")).toEqual([]);
      expect(await read(catalogPath)).toEqual(before);
    });
  });

  it("admits and decodes before credential and scope checks, then parses", {
    timeout: 15_000,
  }, async () => {
    await withServer(async ({ http, port }) => {
      const { credential } = await http.token(
        "m53-reader",
        "default",
        "read-only",
      );
      const send = async (
        status: number,
        profile: string,
        body: unknown,
        authorization: string | null,
      ) =>
        (
          await http.call("POST", route(profile), status, {
            payload: body,
            authorization,
          })
        ).body;
      expect(await send(400, "default", { ...clock, text: "" }, null)).toEqual(
        badRequest,
      );
      expect(
        await send(400, "foreign", { ...clock, text: "" }, credential),
      ).toEqual(badRequest);
      const malformed = await fetch(
        `http://127.0.0.1:${port}${route("default")}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{",
          signal: AbortSignal.timeout(6000),
        },
      );
      expect(malformed.status).toBe(400);
      expect(await malformed.json()).toEqual(badRequest);
      const parserFailure = { ...clock, text: "tomorrow" };
      expect(await send(401, "default", parserFailure, null)).toEqual(
        accessError("Unauthorized", "invalid_credential"),
      );
      expect(await send(403, "foreign", parserFailure, credential)).toEqual(
        accessError("Forbidden", "profile_scope"),
      );
      const query = await http.call(
        "POST",
        `${route("default")}?extra=1`,
        400,
        {
          payload: parserFailure,
          authorization: null,
        },
      );
      expect(query.body).toEqual({
        code: "invalid_query",
        message: "Unknown query parameter: extra",
        generated_at: expect.any(String),
        exit_code: 2,
        exit_meaning: "validation or usage",
      });
      expect(
        await send(
          400,
          "default",
          { ...payload, text: "🌿".repeat(1001) },
          credential,
        ),
      ).toEqual(badRequest);
      expect(
        await send(
          200,
          "default",
          { ...payload, text: "🌿".repeat(1000) },
          credential,
        ),
      ).toMatchObject({ title: "🌿".repeat(1000) });
      const now = "2026-10-27T02:00:00.1234567890123456789Z";
      expect(
        await send(422, "default", { ...payload, now }, credential),
      ).toEqual(
        invalidTask(
          `RangeError: '${now}' is not a valid Temporal.Instant string`,
        ),
      );
      expect(
        await send(
          400,
          "default",
          { ...payload, now: now.replace("Z", "0Z") },
          credential,
        ),
      ).toEqual(badRequest);
    });
  });

  it.skipIf(!controlBinary)(
    "distinguishes a tombstone from absence and a real authority fault from parser refusal",
    {
      timeout: 15_000,
    },
    async () => {
      await withServer(async ({ http, database, home }) => {
        const reader = (await http.token("m53-reader", "default", "read-only"))
          .credential;
        const fault = (
          await http.token("fault-witness", "default", "read-only")
        ).credential;
        changeScratchStore(database, home, "tombstone");
        const invalid = { ...clock, text: "tomorrow" };
        expect(
          (await http.call("POST", route("foreign"), 404, { payload: invalid }))
            .body,
        ).toEqual({
          code: "not_found",
          message: "Profile not found; choose a Profile from GET /profiles",
          generated_at: expect.any(String),
          exit_code: 3,
          exit_meaning: "not found or auth missing",
        });
        expect(
          (
            await http.call("POST", route("foreign"), 403, {
              payload,
              authorization: reader,
            })
          ).body,
        ).toEqual(accessError("Forbidden", "profile_scope"));
        changeScratchStore(database, home, "fault");
        expect(
          (
            await http.call("POST", route("default"), 500, {
              payload: invalid,
              authorization: fault,
            })
          ).body,
        ).toEqual({
          _tag: "InternalError",
          message: "Storage operation failed",
          exit_code: 1,
          exit_meaning: "runtime failure",
        });
        await http.call("POST", route("default"), 200, {
          payload,
          authorization: reader,
        });
      });
    },
  );
});
