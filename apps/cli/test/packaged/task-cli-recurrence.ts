import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  createServer as createHttp,
  type IncomingHttpHeaders,
} from "node:http";
import { createServer, type Socket } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  ProvisioningRequest,
  provisioningSocketPath,
} from "@todo/contract/provisioning";
import type { Invoke } from "./task-cli-types.ts";
import {
  type BootstrapFault,
  proveWriteEnrichment,
  type WireIdentity,
} from "./task-cli-write-enrichment.ts";

const rule = {
  dtstart: { kind: "date", date: "2031-02-10" },
  rrule: "FREQ=DAILY;COUNT=2",
  exdate: [],
};

type EnrichmentObservation = {
  faults: BootstrapFault[];
  writes: number[];
  reads: (BootstrapFault | "live")[];
  readIds: WireIdentity[];
  writeIds: WireIdentity[];
  firstRead?: number;
};

function wireIdentity(headers: IncomingHttpHeaders): WireIdentity {
  const requestId = headers["x-todo-request"];
  const traceId = headers["x-todo-trace"];
  assert(typeof requestId === "string" && typeof traceId === "string");
  return { requestId, traceId };
}

export async function proveRecurrence({
  invoke,
  database,
  proxied,
  sessionPath,
  port,
  build,
  bearer,
}: {
  invoke: Invoke;
  database: string;
  proxied: string;
  sessionPath: string;
  port: number;
  build: string;
  bearer: string;
}) {
  const dispatched: { path: string; payload: unknown }[] = [];
  const errors: unknown[] = [];
  let loseReply = false;
  let observation: EnrichmentObservation | undefined;
  const origin = `http://127.0.0.1:${port}`;
  const proxy = createHttp(async (request, reply) => {
    const cancelled = new AbortController();
    reply.once("close", () => cancelled.abort());
    try {
      const path = request.url ?? "";
      assert(path.startsWith("/") && !path.startsWith("//"));
      const method = request.method ?? "GET";
      if (
        observation &&
        method === "GET" &&
        request.headers.accept?.includes("text/event-stream")
      ) {
        const fault = observation.faults.shift();
        observation.firstRead ??= performance.now();
        observation.reads.push(fault ?? "live");
        observation.readIds.push(wireIdentity(request.headers));
        if (fault === "disconnect") {
          request.socket.destroy();
          return;
        }
        if (fault === "stall") return;
        if (fault === "empty-200") {
          reply.writeHead(200, {
            "Content-Type": "text/event-stream",
            "X-Todo-Contract-Major": "1",
          });
          reply.end();
          return;
        }
        if (fault) {
          if (fault === "slow-503")
            await delay(620, undefined, { signal: cancelled.signal });
          reply.writeHead(503, {
            "Content-Type": "application/json",
            "X-Todo-Contract-Major": "1",
          });
          reply.end(JSON.stringify({ message: "Fixture read unavailable" }));
          return;
        }
      }
      const chunks: Uint8Array[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString("utf8");
      const headers = new Headers();
      if (request.headers.authorization)
        headers.set("Authorization", request.headers.authorization);
      if (body) headers.set("Content-Type", "application/json");
      if (method === "PATCH" || method === "POST") {
        assert.equal(headers.get("authorization"), `Bearer ${bearer}`);
        observation?.writeIds.push(wireIdentity(request.headers));
        dispatched.push({
          path: new URL(path, origin).pathname,
          payload: JSON.parse(body),
        });
      }
      const response = await fetch(`${origin}${path}`, {
        method,
        headers,
        ...(body && { body }),
        redirect: "error",
        signal: AbortSignal.any([cancelled.signal, AbortSignal.timeout(5000)]),
      });
      if (method === "POST" || method === "PATCH")
        observation?.writes.push(response.status);
      const responseHeaders = {
        "Content-Type":
          response.headers.get("Content-Type") ?? "application/json",
        "X-Todo-Contract-Major":
          response.headers.get("X-Todo-Contract-Major") ?? "",
      };
      if (responseHeaders["Content-Type"].startsWith("text/event-stream")) {
        assert(response.body);
        reply.writeHead(response.status, responseHeaders);
        const stream = response.body.getReader();
        for (;;) {
          const { done, value } = await stream.read();
          if (done) break;
          reply.write(value);
        }
        reply.end();
        return;
      }
      const bytes = await response.arrayBuffer();
      if (loseReply && method === "PATCH") {
        assert.equal(response.status, 200);
        reply.writeHead(200, { ...responseHeaders, "Content-Length": "1024" });
        reply.write("{", () => reply.destroy());
        return;
      }
      reply.writeHead(response.status, responseHeaders);
      reply.end(Buffer.from(bytes));
    } catch (error) {
      if (!cancelled.signal.aborted) errors.push(error);
      reply.destroy();
    }
  });
  const connections = new Set<Socket>();
  const unix = createServer({ allowHalfOpen: true }, (socket) => {
    const bytes: Buffer[] = [];
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
    socket.on("data", (chunk: Buffer) => bytes.push(chunk));
    socket.once("end", () => {
      try {
        assert.deepEqual(
          decodeProvisioningFrame(ProvisioningRequest, Buffer.concat(bytes)),
          { kind: "endpoint" },
        );
        const address = proxy.address();
        assert(address && typeof address !== "string");
        socket.end(
          encodeProvisioningFrame({
            kind: "endpoint",
            port: address.port,
            build,
            contract_major: 1,
          }),
        );
      } catch (error) {
        errors.push(error);
        socket.destroy();
      }
    });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      proxy.once("error", reject);
      proxy.listen(0, "127.0.0.1", resolve);
    });
    const address = proxy.address();
    assert(address && typeof address !== "string");
    assert(![4310, 14310].includes(address.port));
    console.log(
      JSON.stringify({ proxyPort: address.port, upstreamPort: port }),
    );
    mkdirSync(`${proxied}.credentials`, { mode: 0o700 });
    writeFileSync(sessionPath, bearer, { mode: 0o600 });
    await new Promise<void>((resolve, reject) => {
      unix.once("error", reject);
      unix.listen(provisioningSocketPath(proxied), resolve);
    });
    const run = async (argv: readonly string[], db = proxied) => {
      const result = await invoke(db, argv);
      assert.equal(result.exitCode, 0);
      assert.equal(result.stderr, "");
      return result.value;
    };

    const flag = JSON.stringify(rule);
    const prefix = "/profiles/default";
    const duplicate = [
      "--depends-on",
      "duplicate",
      "--depends-on",
      "duplicate",
    ];
    const missingTitle =
      "Add a title. Dates, p1-p4, #tags and @project are not part of it.";
    for (const [args, message] of [
      [["p1", "--recurrence", flag, ...duplicate], missingTitle],
      [["p1", "--recurrence", "{"], missingTitle],
      [
        ["File invoice", "--recurrence", flag, ...duplicate],
        "--depends-on requires distinct nonempty Task ids, at most 13 and at most 200 characters each. Choose visible Tasks in this Profile and retry.",
      ],
    ] as const) {
      const result = await invoke(proxied, ["add", "--parse", ...args]);
      assert.deepEqual(
        [
          result.exitCode,
          result.value.code,
          result.value.message,
          result.stderr,
        ],
        [2, "invalid_args", message, ""],
      );
      assert.deepEqual(
        dispatched.splice(0).map(({ path }) => path),
        [`${prefix}/quick-add/parse`],
      );
    }
    assert.deepEqual((await run(["list"], database)).tasks, []);

    const literal = await run([
      "add",
      "Recurring invoice",
      "--recurrence",
      flag,
      "--desc",
      "Monthly review",
      "--due",
      "2031-02-11",
      "--priority",
      "P2",
    ]);
    assert.deepEqual(
      [
        literal.task.title,
        literal.task.description,
        literal.task.priority,
        literal.task.scheduled_at,
        literal.task.due_at,
        literal.task.version,
      ],
      ["Recurring invoice", "Monthly review", "P2", undefined, "2031-02-11", 1],
    );
    assert.deepEqual(literal.task.occurrence, {
      id: literal.task.occurrence.id,
      series_id: literal.task.occurrence.series_id,
      date: "2031-02-10",
      time: rule.dtstart,
    });
    assert.deepEqual(
      [literal.task.recurrence, literal.task.series_id],
      [rule, literal.task.occurrence.series_id],
    );
    const literalHistory = await run(["history", literal.task.id], database);
    assert.deepEqual(literalHistory.entries[0].event.series.recurrence, rule);
    assert.deepEqual(dispatched.pop(), {
      path: `${prefix}/series`,
      payload: {
        task: {
          title: "Recurring invoice",
          description: "Monthly review",
          priority: "P2",
          due_at: { kind: "date", date: "2031-02-11" },
          attachments: [],
        },
        recurrence: rule,
      },
    });

    const parsed = await run([
      "add",
      "--parse",
      "File invoice p1 @Draft #Parsed",
      "--priority",
      "P4",
      "--project=",
      "--tag",
      "Explicit",
      "--recurrence",
      flag,
    ]);
    assert.deepEqual(
      [
        parsed.task.title,
        parsed.task.priority,
        parsed.task.tags,
        parsed.task.project,
        parsed.task.occurrence.date,
      ],
      ["File invoice", "P4", ["explicit", "parsed"], undefined, "2031-02-10"],
    );
    assert.deepEqual(
      [parsed.task.recurrence, parsed.task.series_id],
      [rule, parsed.task.occurrence.series_id],
    );
    assert.deepEqual(
      dispatched.splice(0).map(({ path }) => path),
      [`${prefix}/quick-add/parse`, `${prefix}/series`],
    );

    const ordinary = await run(["add", "Attach me", "--recurrence", ""]);
    const id = ordinary.task.id;
    assert.equal(ordinary.task.occurrence, undefined);
    assert.equal(dispatched.pop()?.path, `${prefix}/tasks`);
    const target = `${prefix}/tasks/${id}`;
    const edit = (version: string, ...argv: string[]) => [
      "edit",
      id,
      "--expected-version",
      version,
      ...argv,
    ];
    const attached = await run(
      edit("1", "--title", "Attached", "--recurrence", flag),
    );
    assert.equal(attached.task.version, 2);
    assert.equal(attached.task.occurrence.date, "2031-02-10");
    assert.deepEqual(
      [attached.task.recurrence, attached.task.series_id],
      [rule, attached.task.occurrence.series_id],
    );
    assert.deepEqual(dispatched.pop(), {
      path: `${target}/recurrence`,
      payload: {
        from_version: 1,
        changes: { title: "Attached", project_id: null },
        recurrence: rule,
      },
    });
    const stale = await invoke(
      proxied,
      edit("1", "--title", "Stale", "--recurrence", flag),
    );
    assert.deepEqual(
      [stale.exitCode, stale.value.code, stale.value.details.current_version],
      [4, "occ_conflict", 2],
    );
    assert.deepEqual(
      stale.value.details.latest.occurrence,
      attached.task.occurrence,
    );
    assert.deepEqual(stale.value.details.latest.recurrence, rule);
    assert.equal(dispatched.pop()?.path, `${target}/recurrence`);
    const current = await run(["show", id], database);
    assert.deepEqual(
      [current.task.version, current.task.title],
      [2, "Attached"],
    );

    const ordinaryEdit = await run(edit("2", "--title", "Occurrence edited"));
    assert.deepEqual(
      [ordinaryEdit.task.version, ordinaryEdit.task.occurrence],
      [3, attached.task.occurrence],
    );
    assert.equal(dispatched.pop()?.path, target);

    loseReply = true;
    const updatedRule = { ...rule, rrule: "FREQ=DAILY;COUNT=3" };
    const lost = await invoke(
      proxied,
      edit("3", "--recurrence", JSON.stringify(updatedRule)),
    );
    assert.deepEqual(
      [lost.exitCode, lost.value.code],
      [1, "write_outcome_unknown"],
    );
    assert.deepEqual(dispatched.splice(0), [
      {
        path: `${target}/recurrence`,
        payload: {
          from_version: 3,
          changes: { project_id: null },
          recurrence: updatedRule,
        },
      },
    ]);
    loseReply = false;
    const recovered = await run(["show", id], database);
    assert.deepEqual(
      [recovered.task.version, recovered.task.occurrence],
      [4, attached.task.occurrence],
    );
    assert.deepEqual(recovered.task.recurrence, updatedRule);
    for (const version of [4, 5]) {
      const cleared = await run(edit(String(version), "--recurrence", ""));
      assert.deepEqual(
        [
          cleared.task.version,
          cleared.task.occurrence,
          cleared.task.scheduled_at,
        ],
        [version + 1, undefined, "2031-02-10"],
      );
      assert(!Object.hasOwn(cleared.task, "recurrence"));
      assert(!Object.hasOwn(cleared.task, "series_id"));
      assert.deepEqual(dispatched.pop(), {
        path: `${target}/recurrence`,
        payload: {
          from_version: version,
          changes: { project_id: null },
          recurrence: null,
        },
      });
    }
    const { entries } = await run(["history", id], database);
    assert.deepEqual(
      entries.map(
        ({
          outcome,
          from_version,
          to_version,
        }: {
          outcome: string;
          from_version: number | null;
          to_version: number | null;
        }) => [outcome, from_version, to_version],
      ),
      [
        ["committed", null, 1],
        ["committed", 1, 2],
        ["rejected", 1, null],
        ["committed", 2, 3],
        ["committed", 3, 4],
        ["committed", 4, 5],
        ["committed", 5, 6],
      ],
    );
    assert.deepEqual(entries[3].event.series_after, null);
    assert.deepEqual(entries[4].event.series_after.recurrence, updatedRule);
    assert.equal(
      entries[5].event.series_after.deleted_at,
      entries[5].event.occurred_at,
    );
    assert.deepEqual(
      [entries[6].event.series_before, entries[6].event.series_after],
      [null, null],
    );
    await proveWriteEnrichment(
      async (args, faults) => {
        const capture: EnrichmentObservation = {
          faults: [...faults],
          writes: [],
          reads: [],
          readIds: [],
          writeIds: [],
        };
        observation = capture;
        try {
          const command = await invoke(proxied, args);
          const result = {
            command,
            writes: capture.writes,
            reads: capture.reads,
            readIds: capture.readIds,
            writeIds: capture.writeIds,
            readMs:
              performance.now() - (capture.firstRead ?? performance.now()),
          };
          console.log(
            JSON.stringify({
              enrichmentProbe: args[0],
              writes: result.writes,
              reads: result.reads,
              writeIds: result.writeIds,
              readIds: result.readIds,
              readMs: result.readMs,
            }),
          );
          return result;
        } finally {
          observation = undefined;
        }
      },
      invoke,
      database,
      flag,
    );
    assert.deepEqual(errors, []);
  } finally {
    for (const socket of connections) socket.destroy();
    if (unix.listening)
      await new Promise<void>((done) => unix.close(() => done()));
    proxy.closeAllConnections();
    if (proxy.listening)
      await new Promise<void>((done) => proxy.close(() => done()));
    assert.equal(proxy.address(), null);
    assert.equal(unix.address(), null);
    console.log(JSON.stringify({ proxyReleased: true }));
  }
}
