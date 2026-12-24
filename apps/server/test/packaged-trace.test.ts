import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { CONTRACT_ID, TaskRead, TaskWrite } from "@todo/contract";
import {
  DiagnosticEvent,
  DiagnosticRunId,
  RecordingStatus,
} from "@todo/profiler";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const packageDir = process.env.TODO_RECORDER_TEST_PACKAGE ?? "";
const trace = "98c26fb2-32bd-4b23-a009-12384d789000";
const createAndConfirm = "98c26fb2-32bd-4b23-a009-12384d789002";
const create = {
  request: "98c26fb2-32bd-4b23-a009-12384d789001",
  action: createAndConfirm,
};
const show = {
  request: "98c26fb2-32bd-4b23-a009-12384d789003",
  action: createAndConfirm,
};
const control = {
  request: "98c26fb2-32bd-4b23-a009-12384d789005",
  action: "98c26fb2-32bd-4b23-a009-12384d789006",
};
const decodePages = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      kind: Schema.Literal("page"),
      batch_id: DiagnosticRunId,
      next: Schema.Null,
      run: Schema.Unknown,
      events: Schema.Array(DiagnosticEvent),
      status: RecordingStatus,
    }),
  ),
  { onExcessProperty: "error" },
);
const decodeWrite = Schema.decodeUnknownSync(TaskWrite);
const decodeRead = Schema.decodeUnknownSync(TaskRead);
type Span = Extract<DiagnosticEvent, { name: "span.finished" }>;

function joins({ request, action }: typeof show, traceId?: string) {
  return {
    "X-Todo-Request": request,
    "X-Todo-Action": action,
    ...(traceId === undefined ? {} : { "X-Todo-Trace": traceId }),
  };
}

function timing(
  spans: readonly Span[],
  stages: readonly (readonly [Span["stage"], string])[],
) {
  return stages
    .map(([stage, label]) => {
      const observed = spans.filter((span) => span.stage === stage);
      expect(observed.length, stage).toBeGreaterThan(0);
      const duration = observed.reduce(
        (sum, span) => sum + span.duration_ms,
        0,
      );
      return `${label};dur=${Number(duration.toFixed(3))}`;
    })
    .join(", ");
}

function requestSpans(
  spans: readonly Span[],
  expected: typeof show,
  traceId?: string,
) {
  const observed = spans.filter((span) => span.request_id === expected.request);
  expect(observed.length, expected.request).toBeGreaterThan(0);
  expect([...new Set(observed.map((span) => span.action_id))]).toEqual([
    expected.action,
  ]);
  if (traceId)
    expect([...new Set(observed.map((span) => span.trace_id))]).toEqual([
      traceId,
    ]);
  else expect(observed.map((span) => span.trace_id)).not.toContain(trace);
  for (const span of observed) {
    expect(span.start_ms).toBeGreaterThanOrEqual(0);
    expect(span.duration_ms).toBeGreaterThanOrEqual(0);
    expect(span.outcome).toBe("completed");
  }
  return observed;
}

// The test runner and its packaged descendants inherit the established isolation profile.
describe.skipIf(!packageDir)("packaged authenticated Task Trace", () => {
  it("reopens joined Create and Show Spans with literal request and action IDs", {
    timeout: 24000,
  }, async () => {
    const home = createScratchDirectory("m29-trace-");
    try {
      const server = launchServer(
        resolve(packageDir, "todo-server"),
        home.path,
      );
      const passphrase = randomBytes(24).toString("base64url");
      const title = "Private M2-9 Task title sentinel";
      const description = "Private M2-9 Task description sentinel";
      const profile = "trace-proof";
      const tasks = `/profiles/${profile}/tasks`;
      const { ready, bearer, task, headers } = await (async () => {
        try {
          const ready = await server.ready;
          const http = caller(ready.port);
          await http.health(ready.build);
          expect(
            await provision(join(home.path, ".todo", "todo.db.sock"), {
              kind: "init",
              profile,
              passphrase,
            }),
          ).toEqual({
            kind: "initialized",
            operation_position: { generation: "initial", seq: 1 },
          });
          const bearer = await http.login(passphrase);
          const created = await http.call("POST", tasks, 200, {
            headers: joins(create, trace),
            payload: { title, description },
          });
          const task = decodeWrite(created.body);
          expect(task.operation_position).toMatchObject({
            seq: expect.any(Number),
          });
          const path = `${tasks}/${task.id}`;
          const shown = await http.call("GET", path, 200, {
            headers: joins(show, trace),
          });
          const unjoined = await http.call("GET", path, 200, {
            headers: joins(control),
          });
          for (const response of [shown, unjoined]) {
            const read = decodeRead(response.body);
            expect({
              id: read.id,
              title: read.title,
              description: read.description,
              version: read.version,
              status: read.status,
            }).toEqual({
              id: task.id,
              title,
              description,
              version: 1,
              status: "open",
            });
          }
          return {
            ready,
            bearer,
            task,
            headers: [created, shown, unjoined].map(({ headers }) =>
              headers.get("server-timing"),
            ),
          };
        } finally {
          expect((await server.stop()).stderr).toBe("");
        }
      })();

      const reader = spawnSync(
        resolve(packageDir, "recording-runtime"),
        ["read"],
        {
          cwd: join(home.path, "elsewhere"),
          env: {
            PATH: process.env.PATH,
            HOME: home.path,
            USERPROFILE: home.path,
            TMPDIR: join(home.path, "tmp"),
          },
          encoding: "utf8",
          timeout: 9000,
        },
      );
      expect(reader.error).toBeUndefined();
      expect(reader.signal).toBeNull();
      expect(reader.status).toBe(0);
      expect(reader.stderr).toBe("");

      const stored = readFileSync(
        join(home.path, ".todo", "diagnostic-recordings", "recordings.db"),
      );
      for (const privateValue of [
        bearer,
        passphrase,
        title,
        description,
        task.id,
      ]) {
        expect(reader.stdout.includes(privateValue)).toBe(false);
        expect(stored.includes(privateValue)).toBe(false);
      }

      const pages = decodePages(JSON.parse(reader.stdout));
      expect(pages).toHaveLength(1);
      const [page] = pages;
      if (!page) throw new Error("Recording run missing");
      expect(page.run).toMatchObject({
        app: "server",
        build_id: ready.build,
        contract_id: CONTRACT_ID,
        admission: {
          incomplete: false,
          refused_batches: 0,
          unadmitted_events: 0,
        },
        engine: {
          version: "3.54.1",
          sourceId:
            "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
        },
      });
      const spans = page.events.filter(
        (event) => event.name === "span.finished",
      );
      expect(
        spans.find((span) => span.stage === "engine_load")?.metadata,
      ).toEqual(ready.engine);
      const write = requestSpans(spans, create, trace);
      const read = requestSpans(spans, show, trace);
      const withoutTrace = requestSpans(spans, control);
      expect(spans.filter((span) => span.trace_id === trace)).toEqual([
        ...write,
        ...read,
      ]);

      const observed = [...write, ...read, ...withoutTrace];
      const ids = observed.map((span) => span.span_id);
      expect(ids.every((id) => id !== undefined)).toBe(true);
      expect(new Set(ids).size).toBe(observed.length);
      for (const span of observed) {
        expect({
          build: span.build_id,
          contract: span.contract_id,
          engine: span.engine,
        }).toEqual({
          build: ready.build,
          contract: CONTRACT_ID,
          engine: ready.engine,
        });
      }

      expect(write.map((span) => span.stage)).toEqual(
        expect.arrayContaining([
          "entry",
          "authentication",
          "wal.queue",
          "writer_lock_wait",
          "wal.begin",
          "wal.body",
          "wal.commit",
          "domain",
          "projection",
          "handler",
          "encoding",
        ]),
      );
      for (const readSpans of [read, withoutTrace]) {
        expect(readSpans.map((span) => span.stage)).toEqual(
          expect.arrayContaining([
            "authentication",
            "database",
            "task_materialization",
            "handler",
            "encoding",
          ]),
        );
        for (const stage of ["database", "task_materialization"]) {
          expect(
            readSpans.find((span) => span.stage === stage)?.metadata,
          ).toEqual({
            operation: "tasks.show",
            statement: "store.read",
          });
        }
      }
      expect(headers).toEqual([
        timing(write, [
          ["handler", "todo-handler"],
          ["authentication", "todo-auth"],
          ["writer_lock_wait", "todo-queue"],
          ["domain", "todo-domain"],
          ["encoding", "todo-encode"],
        ]),
        ...[read, withoutTrace].map((spans) =>
          timing(spans, [
            ["handler", "todo-handler"],
            ["authentication", "todo-auth"],
            ["database", "todo-db"],
            ["encoding", "todo-encode"],
          ]),
        ),
      ]);
      const evidence = process.env.TODO_TRACE_TEST_EVIDENCE;
      if (evidence)
        appendFileSync(
          evidence,
          `${JSON.stringify({ ready, headers, write, read, withoutTrace })}\n`,
          { mode: 0o600 },
        );
    } finally {
      home.remove();
    }
  });
});
