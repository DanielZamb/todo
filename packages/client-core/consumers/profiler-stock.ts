import { constants, Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { CONTRACT_ID } from "@todo/contract";
import { ProfileId } from "@todo/domain";
import {
  type DiagnosticEvent,
  DiagnosticRunId,
  decodeDiagnosticEvent,
  readTraceJoins,
} from "@todo/profiler";
import {
  createClientProfiler,
  createLocalClient,
  type RequestTrace,
} from "../src/index.ts";
import { unixExchange } from "./socket-host.ts";
import { stockProcess } from "./stock-process.ts";

declare const TODO_BUILD_ID: string;
const [mode, binary] = process.argv.slice(2);
const build = TODO_BUILD_ID;
assert.ok(mode === "stock" && binary && build && process.env.HOME);
const database = join(process.env.HOME, "profile-proof.db");
const events: DiagnosticEvent[] = [];
const joins: RequestTrace[] = [];
const passphrase = `isolated-${randomUUID()}`;
const title = `private-title-${randomUUID()}`;
let credential = "";
let server: ReturnType<typeof stockProcess> | undefined;
const profiler = createClientProfiler({
  run: {
    run_id: DiagnosticRunId.make(randomUUID()),
    process_role: "cli",
    build_id: build,
    contract_id: CONTRACT_ID,
    mode: "terminal",
    input_kind: "command",
    workload: "cold",
  },
  observe: (event) => events.push(event),
});
const command = profiler.startInteraction({
  inventory_id: "C03",
  subtype: "add",
});
let finishStart: ReturnType<typeof command.startSpan> | undefined;
let port: number;
const host = createLocalClient({
  databasePath: database,
  platform: "macos",
  exchange: unixExchange,
  observe: profiler.observeSpan,
  async http(request) {
    const seen = readTraceJoins(request.headers);
    if (seen.trace_id) {
      assert.ok(seen.request_id && seen.action_id);
      joins.push({
        trace_id: seen.trace_id,
        request_id: seen.request_id,
        action_id: seen.action_id,
      });
    }
    return fetch(request, { redirect: "error" });
  },
});

try {
  const { client, endpoint } = await host.connect({
    ...command.request(),
    start: async () => {
      finishStart = command.startSpan("server_start");
      server = stockProcess(binary, database);
      return server;
    },
  });
  assert.ok(server);
  assert.equal(endpoint.build, build);
  port = endpoint.port;
  assert.ok(port > 0 && port !== 4310 && port !== 14310);
  assert.ok(finishStart);
  finishStart("completed");
  await host.initialize({ profile: "work", passphrase });
  const publicScope = client.setScope({ credential: null, profile: null });
  const session = await publicScope.request((api) =>
    api.signIn.signIn({ payload: { passphrase } }),
  );
  credential = session.credential;
  const scope = client.setScope({
    profile: ProfileId.make("work"),
    credential,
  });
  const write = command.request();
  const created = await scope.request(
    (api, profile) =>
      api.tasks.create({ params: { profile }, payload: { title } }),
    write,
  );
  const read = command.request();
  const tasks = await scope.request(
    (api, profile) => api.tasks.list({ params: { profile }, query: {} }),
    read,
  );
  assert.deepEqual(
    tasks.map(({ id, title }) => [id, title]),
    [[created.id, title]],
  );
  assert.deepEqual(joins.slice(1), [write.trace, read.trace]);
  assert.equal(write.trace.action_id, read.trace.action_id);
  assert.equal(write.trace.trace_id, read.trace.trace_id);
  assert.notEqual(write.trace.request_id, read.trace.request_id);
  command.modelPublished({ generation: 1, total_rows: 1, visible_rows: 1 });
  assert.equal(
    events.filter((event) => event.name === "ui.result.committed").length,
    0,
  );
  await new Promise<void>((resolve, reject) => {
    process.stdout.write(
      '{"endpoint":"independent caller stdout write callback"}\n',
      (error) => {
        if (error) {
          reject(error);
          return;
        }
        command.resultCommitted({
          render_stage: "stdout_drain",
          correct: true,
          outcome: "completed",
        });
        resolve();
      },
    );
  });
  command.end("completed");
} finally {
  if (server) await server.stop();
}

const recordPath = join(
  dirname(database),
  "diagnostic-recordings",
  "recordings.db",
);
const contents = readFileSync(recordPath);
for (const secret of [passphrase, credential, title]) {
  assert.ok(secret.length > 0);
  assert.ok(!contents.includes(Buffer.from(secret)));
  assert.ok(!JSON.stringify(events).includes(secret));
  assert.ok(!`${server.stdout}${server.stderr}`.includes(secret));
}

const stored: DiagnosticEvent[] = [];
const uri = pathToFileURL(recordPath);
uri.searchParams.set("immutable", "1");
const diagnostics = new Database(
  uri.href,
  constants.SQLITE_OPEN_READONLY | constants.SQLITE_OPEN_URI,
);
try {
  const rows = diagnostics
    .query<{ content: string }, []>(
      "SELECT content FROM events ORDER BY ordinal",
    )
    .all();
  for (const { content } of rows) {
    const decoded = decodeDiagnosticEvent(JSON.parse(content));
    assert.equal(decoded.kind, "known");
    stored.push(decoded.event);
  }
} finally {
  diagnostics.close();
}
const requests = joins.slice(1).map((request) => {
  const stages = (all: readonly DiagnosticEvent[]) =>
    all.flatMap((event) =>
      event.name === "span.finished" &&
      event.trace_id === request.trace_id &&
      event.request_id === request.request_id &&
      event.action_id === request.action_id
        ? [event.stage]
        : [],
    );
  const client = stages(events);
  const server = stages(stored);
  assert.deepEqual(client, ["response_handoff", "body_completion", "decode"]);
  for (const stage of ["authentication", "handler", "encoding"] as const)
    assert.ok(server.includes(stage), `Missing server ${stage} on request`);
  return { request: request.request_id, client, server };
});
const owned = events.filter(
  ({ action_id }) => action_id === joins[0]?.action_id,
);
assert.equal(owned[0]?.name, "ui.input.observed");
assert.ok(
  owned.some(
    (event) => event.name === "span.finished" && event.stage === "server_start",
  ),
);
assert.deepEqual(
  owned.slice(-3).map(({ name }) => name),
  ["model.published", "ui.result.committed", "ui.action.ended"],
);

console.log(
  JSON.stringify({
    build,
    port,
    requestedPort: 0,
    serverExit: await server.status,
    trace: joins[0]?.trace_id,
    action: joins[0]?.action_id,
    requests,
    rows: stored.length,
    metadataOnly: true,
  }),
);
