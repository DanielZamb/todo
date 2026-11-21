import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import {
  applyFeedPatch,
  projectionValues,
} from "./fixtures/apply-feed-patch.ts";
import { provision } from "./fixtures/discover-http.ts";
import {
  bootstrap,
  legacy,
  patch,
  reset,
  streamReader,
  streamRequest,
} from "./fixtures/feed-wire.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const tasks = "/profiles/work/tasks";
const document = readFileSync(
  new URL("../../../packages/contract/openapi.json", import.meta.url),
  "utf8",
);
const ready = "event: ready\ndata: null\n\n";
const revoked =
  'event: effect/http-api/stream/failure\ndata: [{"_tag":"Fail","error":{"_tag":"Unauthorized","message":"revoked","exit_code":3,"exit_meaning":"not found or auth missing"}}]\n\n';

function connect(port: number, profile = "work") {
  const origin = `http://127.0.0.1:${port}/profiles/${profile}`;
  return async (
    kind: "events" | "patches",
    credential: string,
    last?: string,
  ) =>
    streamReader(
      await fetch(
        streamRequest(
          `${origin}/${kind}`,
          credential,
          last === undefined ? {} : { "last-event-id": last },
        ),
      ),
    );
}

async function serverCase(
  run: (fixture: {
    root: string;
    database: string;
    start: (database?: string) => ReturnType<typeof launchServer>;
    server: ReturnType<typeof launchServer>;
    port: number;
    secret: string;
    credential: string;
    http: ReturnType<typeof caller>;
  }) => Promise<void>,
) {
  const scratch = createScratchDirectory("m33-");
  const database = join(scratch.path, ".todo", "todo.db");
  const servers: ReturnType<typeof launchServer>[] = [];
  function start(file = database) {
    const server = launchServer(binary, scratch.path, { TODO_DB: file });
    servers.push(server);
    return server;
  }
  try {
    const server = start();
    const { port } = await server.ready;
    expect(port > 0 && port !== 4310 && port !== 14310).toBe(true);
    const secret = randomBytes(24).toString("base64url");
    expect(
      await provision(`${database}.sock`, {
        kind: "init",
        profile: "work",
        passphrase: secret,
      }),
    ).toEqual({
      kind: "initialized",
      operation_position: { generation: "initial", seq: 1 },
    });
    const http = caller(port);
    const credential = await http.login(secret);
    await run({
      root: scratch.path,
      database,
      start,
      server,
      port,
      secret,
      credential,
      http,
    });
  } finally {
    try {
      for (const server of servers.reverse()) await server.stop();
    } finally {
      scratch.remove();
    }
  }
}

describe.skipIf(!binary)("stock packaged SSE routes", () => {
  it(
    "publishes real frames, resumes an independent Session and keeps the credential endings distinct",
    { timeout: 30000 },
    () =>
      serverCase(async ({ database, port, secret, credential, http }) => {
        const response = await fetch(`http://127.0.0.1:${port}/openapi.json`);
        expect(response.headers.get("x-todo-contract-major")).toBe("1");
        expect(await response.text()).toBe(document);
        expect(
          await provision(`${database}.sock`, {
            kind: "init",
            profile: "foreign",
          }),
        ).toEqual({ kind: "initialized" });
        const other = caller(port);
        const secondSession = await other.login(secret);
        const token = await http.token("reader", null, "read-only");
        const scoped = await http.token("work-only", "work", "read-only");
        for (const route of ["events", "patches"]) {
          expect(
            (
              await http.call("GET", `/profiles/foreign/${route}`, 403, {
                authorization: scoped.credential,
              })
            ).body,
          ).toEqual({
            _tag: "Forbidden",
            message: "profile_scope",
            exit_code: 3,
            exit_meaning: "not found or auth missing",
          });
        }
        for (const bad of [
          "-1",
          "01",
          "1.5",
          "1e2",
          "9007199254740992",
          "abc",
        ]) {
          expect(
            (
              await http.call("GET", "/profiles/work/events", 400, {
                headers: { "last-event-id": bad },
              })
            ).content,
          ).toBe(
            '{"_tag":"BadRequest","message":"Invalid Last-Event-ID","exit_code":2,"exit_meaning":"validation or usage"}',
          );
        }
        const before = await http.write("POST", tasks, { title: "First" });
        if (!before.operation_position)
          throw new Error("Missing write position");
        const stream = connect(port);
        const raw = await stream("events", credential);
        expect((await raw.frame()).raw).toBe(ready);
        expect(await legacy(raw)).toMatchObject({
          event: "operation",
          data: {
            profile: "work",
            event: { kind: "AuthChanged", action: "issueToken" },
          },
        });
        const historical = await legacy(raw);
        expect(historical.event).toBe("operation");
        if (
          historical.event !== "operation" ||
          historical.data.event.kind !== "TaskCreated"
        )
          throw new Error("Expected the committed Task creation");
        expect([
          historical.id,
          historical.data.event.task.id,
          historical.data.event.task.entity_version,
          historical.data.event.task.row_version,
        ]).toEqual([String(before.operation_position.seq), before.id, 1, 1]);
        const firstFeed = await stream("patches", credential);
        const base = (await bootstrap(firstFeed)).value;
        const resumedFeed = await stream(
          "patches",
          secondSession,
          base.cursor,
        ).catch((cause: unknown) => {
          throw new Error(
            "Covered Patch resume must open before the next write",
            { cause },
          );
        });
        expect(await resumedFeed.nextMessage()).toBe(":\n\n");
        const invalid = await stream("patches", credential, "not-issued");
        expect(await invalid.nextMessage()).toBe(
          'event: reset\ndata: {"kind":"reset","reason":"cursor_invalid"}\n\n',
        );
        expect(await invalid.nextMessage()).toBeUndefined();
        const rawResumed = await stream("events", secondSession, historical.id);
        expect((await rawResumed.frame()).raw).toBe(ready);

        await http.write("POST", "/profiles/foreign/tasks", {
          title: "Foreign",
        });
        await http.call("PATCH", `${tasks}/${before.id}`, 409, {
          payload: { from_version: 2, changes: { title: "Refused" } },
        });
        const edited = await http.write("PATCH", `${tasks}/${before.id}`, {
          from_version: 1,
          changes: { title: "Second" },
        });
        const published = await patch(firstFeed);
        expect(await patch(resumedFeed)).toEqual({
          ...published,
          view_clock: expect.objectContaining({
            day: published.view_clock.day,
            time_zone: published.view_clock.time_zone,
          }),
        });
        expect(published.through).toEqual(edited.operation_position);
        expect(published.predecessor).toBe(base.cursor);
        expect(
          published.tasks.upserted.map(({ title, version }) => [
            title,
            version,
          ]),
        ).toEqual([["Second", 2]]);
        for (const reader of [raw, rawResumed]) {
          const received = await legacy(reader);
          expect(received).toMatchObject({
            event: "operation",
            id: String(published.through.seq),
            data: {
              event: {
                kind: "TaskEdited",
                after: { row_version: 2, entity_version: 1 },
              },
            },
          });
          await reader.cancel();
        }
        const fresh = await stream("patches", credential);
        expect(projectionValues(applyFeedPatch(base, published))).toEqual(
          projectionValues((await bootstrap(fresh)).value),
        );
        await Promise.all([
          firstFeed.cancel(),
          resumedFeed.cancel(),
          fresh.cancel(),
        ]);

        const retired = await stream(
          "events",
          token.credential,
          String(published.through.seq),
        );
        const silent = await stream("patches", token.credential);
        const signedOut = await stream(
          "events",
          secondSession,
          String(published.through.seq),
        );
        const signedOutPatch = await stream("patches", secondSession);
        expect((await retired.frame()).raw).toBe(ready);
        expect((await signedOut.frame()).raw).toBe(ready);
        await Promise.all([bootstrap(silent), bootstrap(signedOutPatch)]);
        await http.call("DELETE", "/auth/tokens/reader", 204);
        await other.call("DELETE", "/auth/session", 204);
        for (const reader of [retired, signedOut]) {
          expect((await reader.frame()).raw).toBe(revoked);
          expect(await reader.next()).toBeUndefined();
        }
        expect(await silent.next()).toBeUndefined();
        expect(await signedOutPatch.next()).toBeUndefined();
        expect(
          (
            await http.call("GET", "/profiles/work/patches", 401, {
              authorization: token.credential,
              headers: { "last-event-id": "malformed" },
            })
          ).body,
        ).toMatchObject({ _tag: "Unauthorized", message: "revoked" });
        expect(
          (await http.call("GET", "/profiles/missing/patches", 404)).body,
        ).toMatchObject({ code: "not_found" });
      }),
  );

  it(
    "binds keys to exact database paths and reissues the same covered cut after restart",
    { timeout: 30000 },
    () =>
      serverCase(
        async ({ database, start, server, port, credential, http }) => {
          const sidecar = `${database}.cursor-key`;
          const key = readFileSync(sidecar);
          expect([key.length, lstatSync(sidecar).mode & 0o777]).toEqual([
            32, 0o600,
          ]);
          const secondDb = join(dirname(database), "second.db");
          const second = start(secondDb);
          await second.ready;
          expect(readFileSync(`${secondDb}.cursor-key`).equals(key)).toBe(
            false,
          );
          await second.stop();

          await http.write("POST", tasks, { title: "Already present" });
          const initial = await connect(port)("patches", credential);
          const old = (await bootstrap(initial)).value;
          const waiting = initial.next().then(
            (frame) => frame,
            () => undefined,
          );
          await server.stop();
          expect(await waiting).toBeUndefined();
          const restarted = start();
          const nextPort = (await restarted.ready).port;
          const stream = connect(nextPort);
          expect(readFileSync(sidecar).equals(key)).toBe(true);
          expect(
            await reset(await stream("patches", credential, old.cursor)),
          ).toEqual({ kind: "reset", reason: "replay_expired" });
          const replacement = await stream("patches", credential);
          expect((await bootstrap(replacement)).value.cursor).toBe(old.cursor);
          await replacement.cancel();
          const resumed = await stream("patches", credential, old.cursor);
          expect(await resumed.nextMessage()).toBe(":\n\n");
          const writer = caller(nextPort);
          const created = await writer.call("POST", tasks, 200, {
            authorization: credential,
            payload: { title: "After restart" },
          });
          const first = await patch(resumed);
          expect(first.predecessor).toBe(old.cursor);
          expect(first.tasks.upserted.map((task) => task.title)).toEqual([
            "After restart",
          ]);
          expect(created.body).toMatchObject({
            operation_position: first.through,
          });
          await resumed.cancel();
          const fresh = await stream("patches", credential);
          expect(projectionValues(applyFeedPatch(old, first))).toEqual(
            projectionValues((await bootstrap(fresh)).value),
          );
          await fresh.cancel();
          await restarted.stop();
          writeFileSync(sidecar, Buffer.alloc(32, 19));
          const replaced = start();
          const afterReplacement = (await replaced.ready).port;
          expect(
            await reset(
              await connect(afterReplacement)(
                "patches",
                credential,
                old.cursor,
              ),
            ),
          ).toEqual({ kind: "reset", reason: "cursor_invalid" });
        },
      ),
  );

  it(
    "delivers and decodes one full oversized Bootstrap and records its encoding Span",
    { timeout: 85000 },
    () =>
      serverCase(async ({ credential, http, server, start, root }) => {
        const description = "b".repeat(30_000);
        for (let index = 0; index < 1200; index++)
          await http.write("POST", tasks, {
            title: `Large Task ${index}`,
            description,
          });
        await server.stop();
        const measuring = start();
        const open = connect((await measuring.ready).port);
        const reader = await open("patches", credential);
        const { value, bytes } = await bootstrap(reader);
        expect(value.tasks.length).toBe(1200);
        expect(bytes).toBeGreaterThan(32 * 1024 * 1024);
        expect(
          value.tasks.reduce(
            (sum, task) => sum + (task.description?.length ?? 0),
            0,
          ),
        ).toBe(36_000_000);
        const uncovered = await open("patches", credential, value.cursor);
        expect(await uncovered.nextMessage()).toBe(
          'event: reset\ndata: {"kind":"reset","reason":"replay_expired"}\n\n',
        );
        expect(await uncovered.nextMessage()).toBeUndefined();
        const fresh = await open("patches", credential);
        const replacement = await bootstrap(fresh);
        expect([
          replacement.value.cursor,
          replacement.value.tasks.length,
        ]).toEqual([value.cursor, 1200]);
        await fresh.cancel();
        const writer = caller((await measuring.ready).port);
        await writer.call("POST", tasks, 200, {
          authorization: credential,
          payload: { title: "Live after oversized Bootstrap" },
        });
        const next = await patch(reader);
        expect(next.predecessor).toBe(value.cursor);
        expect(next.tasks.upserted.map(({ title }) => title)).toEqual([
          "Live after oversized Bootstrap",
        ]);
        await reader.cancel();
        const stopped = await measuring.stop();
        expect(stopped.stderr).not.toContain("recording unavailable");

        const recorded = new Database(
          join(root, ".todo", "diagnostic-recordings", "recordings.db"),
          { readwrite: true },
        );
        try {
          const rows = recorded
            .query(`SELECT json_extract(content, '$.stage') AS stage,
           json_extract(content, '$.duration_ms') AS duration_ms,
           json_extract(content, '$.metadata.bytes') AS bytes
         FROM events WHERE json_extract(content, '$.metadata.rows') = 1200`)
            .all();
          expect(rows).toEqual(
            expect.arrayContaining([
              { stage: "encoding", duration_ms: expect.any(Number), bytes },
              {
                stage: "task_materialization",
                duration_ms: expect.any(Number),
                bytes: expect.any(Number),
              },
            ]),
          );
          process.stdout.write(
            `${JSON.stringify({ tasks: 1200, bytes, spans: rows })}\n`,
          );
        } finally {
          recorded.close();
        }
      }),
  );
});
