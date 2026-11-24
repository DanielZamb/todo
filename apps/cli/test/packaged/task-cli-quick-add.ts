import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer as createHttp, type ServerResponse } from "node:http";
import { createServer as createUnix, type Socket } from "node:net";
import { exitStatus } from "@todo/contract";
import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  ProvisioningRequest,
  provisioningSocketPath,
} from "@todo/contract/provisioning";
import type { Invoke } from "./task-cli-types.ts";

export const quickAddZone = "Pacific/Kiritimati";

function interrupt(res: ServerResponse) {
  res.writeHead(200, {
    "Content-Type": "application/json",
    "Content-Length": "1024",
    "X-Todo-Contract-Major": "1",
  });
  res.write("{", () => res.destroy());
}

export async function proveQuickAddTransport({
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
  const parsePath = "/profiles/default/quick-add/parse";
  const createPath = "/profiles/default/tasks";
  type Outcome =
    | "upstream"
    | "interrupted"
    | "malformed"
    | 401
    | 403
    | 404
    | 500;
  type RequestRecord = {
    path: string;
    trace: string | string[] | undefined;
    action: string | string[] | undefined;
    request: string | string[] | undefined;
    payload: ReturnType<typeof JSON.parse>;
  };
  let outcome: Outcome = "upstream";
  let dropCreate = false;
  const seen: RequestRecord[] = [];
  const fixtureErrors: unknown[] = [];
  const origin = `http://127.0.0.1:${port}`;
  const http = createHttp(async (req, res) => {
    try {
      const path = req.url ?? "";
      assert(path.startsWith("/") && !path.startsWith("//"));
      const method = req.method ?? "GET";
      const chunks: Uint8Array[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString("utf8");
      if (method === "POST") {
        assert.equal(req.headers.authorization, `Bearer ${bearer}`);
        seen.push({
          path,
          trace: req.headers["x-todo-trace"],
          action: req.headers["x-todo-action"],
          request: req.headers["x-todo-request"],
          payload: JSON.parse(body),
        });
      }
      if (path === parsePath && outcome !== "upstream") {
        if (outcome === "interrupted") return interrupt(res);
        const status = outcome === "malformed" ? 422 : outcome;
        const tag = {
          401: "Unauthorized",
          403: "Forbidden",
          404: undefined,
          422: "InvalidTask",
          500: "InternalError",
        }[status];
        res.writeHead(status, {
          "Content-Type": "application/json",
          "X-Todo-Contract-Major": "1",
        });
        return res.end(
          JSON.stringify(
            status === 422
              ? { unexpected: true }
              : {
                  ...(status === 404
                    ? {
                        generated_at: "2031-01-01T00:00:00Z",
                        code: "not_found",
                      }
                    : { _tag: tag }),
                  ...exitStatus(status === 500 ? 1 : 3),
                  message: "Fixture refusal",
                },
          ),
        );
      }
      const headers = new Headers();
      if (req.headers.authorization)
        headers.set("Authorization", req.headers.authorization);
      if (body) headers.set("Content-Type", "application/json");
      const upstream = await fetch(`${origin}${path}`, {
        method,
        headers,
        ...(body && { body }),
        signal: AbortSignal.timeout(5000),
      });
      const bytes = await upstream.arrayBuffer();
      if (path === createPath && dropCreate) {
        assert.equal(upstream.status, 200);
        return interrupt(res);
      }
      res.writeHead(upstream.status, {
        "Content-Type":
          upstream.headers.get("Content-Type") ?? "application/json",
        "X-Todo-Contract-Major":
          upstream.headers.get("X-Todo-Contract-Major") ?? "",
      });
      res.end(Buffer.from(bytes));
    } catch (error) {
      fixtureErrors.push(error);
      res.destroy();
    }
  });
  const connections = new Set<Socket>();
  const unix = createUnix({ allowHalfOpen: true }, (socket) => {
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
    const chunks: Buffer[] = [];
    socket.on("data", (chunk: Buffer) => chunks.push(chunk));
    socket.once("end", () => {
      try {
        assert.deepEqual(
          decodeProvisioningFrame(ProvisioningRequest, Buffer.concat(chunks)),
          { kind: "endpoint" },
        );
        const address = http.address();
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
        fixtureErrors.push(error);
        socket.destroy();
      }
    });
  });

  try {
    await new Promise<void>((done, fail) => {
      http.once("error", fail);
      http.listen(0, "127.0.0.1", done);
    });
    const address = http.address();
    assert(address && typeof address !== "string");
    assert(![4310, 14310].includes(address.port));
    console.log(
      JSON.stringify({ proxyPort: address.port, upstreamPort: port }),
    );
    mkdirSync(`${proxied}.credentials`, { mode: 0o700 });
    writeFileSync(sessionPath, bearer, { mode: 0o600 });
    await new Promise<void>((done, fail) => {
      unix.once("error", fail);
      unix.listen(provisioningSocketPath(proxied), done);
    });

    const refusal = async (
      args: readonly string[],
      exit: 1 | 2 | 3,
      code: string,
      message: string,
      paths: readonly string[],
    ) => {
      seen.length = 0;
      const result = await invoke(proxied, ["add", ...args]);
      assert.deepEqual(fixtureErrors, []);
      assert.deepEqual(
        seen.map(({ path }) => path),
        paths,
      );
      assert.equal(result.stderr, "");
      assert.equal(result.exitCode, exit);
      const { generated_at, ...value } = result.value;
      assert(Number.isFinite(Date.parse(generated_at)));
      assert.deepEqual(value, { code, message, ...exitStatus(exit) });
      console.log(JSON.stringify({ requests: seen, failure: value }));
    };

    await refusal(
      ["--parse", "p1", "#ops"],
      2,
      "invalid_args",
      "Add a title. Dates, p1-p4, #tags and @project are not part of it.",
      [parsePath],
    );
    await refusal(
      [
        "--parse",
        "Valid",
        "title",
        "--depends-on",
        "same",
        "--depends-on",
        "same",
      ],
      2,
      "invalid_args",
      "--depends-on requires distinct nonempty Task ids, at most 13 and at most 200 characters each. Choose visible Tasks in this Profile and retry.",
      [parsePath],
    );

    for (const status of [401, 403, 404, 500] as const) {
      outcome = status;
      const [exit, code, message] = (
        {
          401: [
            3,
            "auth_required",
            "invalid or expired session; run todo login --profile default",
          ],
          403: [
            3,
            "auth_required",
            "invalid or expired session; run todo login --profile default",
          ],
          404: [
            3,
            "not_found",
            "Profile not found; run todo init --profile <name>",
          ],
          500: [1, "runtime_error", "The Todo command failed."],
        } as const
      )[status];
      await refusal(["--parse", "Valid", "title"], exit, code, message, [
        parsePath,
      ]);
    }
    outcome = "malformed";
    await refusal(
      ["--parse", "Valid", "title"],
      1,
      "invalid_response",
      "The Todo response did not match the contract (HTTP 422).",
      [parsePath],
    );

    outcome = "interrupted";
    await refusal(
      ["--parse", "Valid", "title"],
      1,
      "server_required",
      "Could not reach the Todo server.",
      [parsePath],
    );
    assert.deepEqual((await invoke(database, ["list"])).value.tasks, []);

    outcome = "upstream";
    dropCreate = true;
    const before = Date.now();
    await refusal(
      [
        "--parse",
        "Write",
        "one",
        "report",
        "tomorrow",
        "scheduled:2031-02-10",
        "9am",
        "p1",
        "@Draft",
        "#Original",
        "#Both",
        "--project=",
        "--priority",
        "P4",
        "--tag",
        "both, New",
      ],
      1,
      "write_outcome_unknown",
      "The server may have applied this command. Inspect History before retrying.",
      [parsePath, createPath],
    );
    const [parse, create] = seen;
    assert(parse && create);
    assert.deepEqual(parse.payload, {
      text: "Write one report tomorrow scheduled:2031-02-10 9am p1 @Draft #Original #Both",
      now: parse.payload.now,
      time_zone: quickAddZone,
    });
    const now = Date.parse(parse.payload.now);
    assert(now >= before && now <= Date.now());
    const localDay = new Intl.DateTimeFormat("sv-SE", {
      timeZone: quickAddZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
    const tomorrow = new Date(Date.parse(localDay) + 86_400_000)
      .toISOString()
      .slice(0, 10);
    assert.deepEqual(create.payload, {
      title: "Write one report",
      priority: "P4",
      project_name: "",
      due_at: { kind: "date", date: tomorrow },
      scheduled_at: {
        kind: "instant",
        utc: "2031-02-09T19:00:00Z",
        time_zone: quickAddZone,
      },
      tag_names: ["both", "original", "both, New"],
      attachments: [],
    });
    const uuid = /^[a-f0-9-]{36}$/u;
    for (const value of [
      parse.trace,
      parse.action,
      parse.request,
      create.request,
    ])
      assert.match(String(value), uuid);
    assert.equal(create.trace, parse.trace);
    assert.equal(create.action, parse.action);
    assert.notEqual(create.request, parse.request);
    const list = await invoke(database, ["list"]);
    assert.equal(list.exitCode, 0);
    assert.equal(list.value.tasks.length, 1);
    const [task] = list.value.tasks;
    assert.deepEqual(
      [task.title, task.due_at, task.scheduled_at, task.version],
      ["Write one report", tomorrow, "2031-02-09T19:00:00Z", 1],
    );
    const history = await invoke(database, ["history", task.id]);
    assert.equal(history.exitCode, 0);
    assert.equal(history.value.entries.length, 1);
    const [entry] = history.value.entries;
    assert.deepEqual(
      [
        entry.event.kind,
        entry.event.task.row_version,
        entry.event.task.entity_version,
      ],
      ["TaskCreated", 1, 1],
    );
    console.log(
      JSON.stringify({
        interruptedParseCreates: 0,
        interruptedCreateDispatches: 1,
        committedTasks: 1,
        historyEntries: 1,
      }),
    );
  } finally {
    for (const socket of connections) socket.destroy();
    await new Promise<void>((done) => unix.close(() => done()));
    http.closeAllConnections();
    await new Promise<void>((done) => http.close(() => done()));
    assert.equal(http.address(), null);
    assert.equal(unix.address(), null);
    console.log(JSON.stringify({ proxyReleased: true }));
  }
}
