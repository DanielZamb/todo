import assert from "node:assert/strict";
import { join } from "node:path";
import { CONTRACT_ID } from "@todo/contract";
import { ProfileId } from "@todo/domain";
import { type DiagnosticEvent, DiagnosticRunId } from "@todo/profiler";
import { createClientProfiler, createLocalClient } from "../src/index.ts";
import {
  patchFields,
  preparedFields,
  scopeChange,
  superseded,
} from "../test/query-cut-cases.ts";
import {
  binaryOrder,
  matching,
  planningStages,
  stageMeter,
  typedWords,
} from "../test/query-pipeline-cases.ts";
import { searchPaths } from "../test/query-search-cases.ts";
import { snapshotWhen } from "../test/sync-fixture.ts";
import { unixExchange } from "./socket-host.ts";
import { stockProcess } from "./stock-process.ts";

declare const TODO_BUILD_ID: string;
const cases = {
  binaryOrder,
  patchFields,
  preparedFields,
  scopeChange,
  superseded,
  planningStages,
  stageMeter,
  typedWords,
  searchPaths,
};
const [mode, selected] = process.argv.slice(2);
if (mode === "stock") {
  assert.ok(selected && process.env.HOME);
  await stock(selected, process.env.HOME);
} else {
  assert.equal(mode, "controlled");
  const chosen = Object.entries(cases).filter(
    ([name]) => !selected || name === selected,
  );
  assert.ok(chosen.length > 0);
  for (const [name, run] of chosen) {
    await run(assert.deepStrictEqual);
    console.log(JSON.stringify({ case: name, passed: true }));
  }
}

async function stock(binary: string, home: string) {
  const build = TODO_BUILD_ID;
  const databasePath = join(
    home,
    `query-${crypto.randomUUID().slice(0, 8)}.db`,
  );
  const server = stockProcess(binary, databasePath);
  const events: DiagnosticEvent[] = [];
  const profiler = createClientProfiler({
    run: {
      run_id: DiagnosticRunId.make(crypto.randomUUID()),
      process_role: "cli",
      build_id: build,
      contract_id: CONTRACT_ID,
      mode: "terminal",
      input_kind: "command",
      workload: "warm",
    },
    observe: (observed) => events.push(observed),
  });
  const host = createLocalClient({
    databasePath,
    platform: "macos",
    exchange: unixExchange,
    observe: profiler.observeSpan,
  });
  try {
    const { client, endpoint } = await host.connect({
      start: async () => server,
    });
    assert.equal(endpoint.build, build);
    assert.ok(
      endpoint.port > 0 && endpoint.port !== 4310 && endpoint.port !== 14310,
    );
    const passphrase = `todo-proof-${crypto.randomUUID()}`;
    await host.initialize({ profile: "work", passphrase });
    const profile = ProfileId.make("work");
    const { credential } = await client
      .setScope({ credential: null, profile: null })
      .request((api) => api.signIn.signIn({ payload: { passphrase } }));
    const scope = client.setScope({ profile, credential });
    const created = await scope.request((api, profile) =>
      api.tasks.create({
        params: { profile },
        payload: { title: "🧭 Straße", priority: "P1" },
      }),
    );
    const sync = client.syncProfile({ profile, credential });
    try {
      await snapshotWhen(sync, ({ tasks }) => tasks.has(created.id));
      const interaction = profiler.startInteraction({
        inventory_id: "C02",
        subtype: "list",
      });
      const options = interaction.request();
      const result = await sync.queryTasks(
        {
          view: { kind: "list" },
          input: { kind: "mixed", source: "strasse p1" },
        },
        options,
      );
      const expected = [[created.id, [{ field: "title", start: 3, end: 9 }]]];
      assert.deepStrictEqual(matching(result), expected);
      interaction.modelPublished({
        generation: 1,
        total_rows: 1,
        visible_rows: 1,
      });
      await new Promise<void>((resolve, reject) =>
        process.stdout.write(
          `${JSON.stringify({ endpoint: "stdout_drain", matches: expected })}\n`,
          (error) => {
            if (error) return reject(error);
            interaction.resultCommitted({
              render_stage: "stdout_drain",
              correct: true,
              outcome: "completed",
            });
            resolve();
          },
        ),
      );
      interaction.end("completed");
      const joined = events.filter(
        ({ trace_id }) => trace_id === options.trace.trace_id,
      );
      const spans = joined.flatMap((event) =>
        event.name === "span.finished" ? [event.stage] : [],
      );
      assert.deepStrictEqual(spans, ["graph", "domain", "search_evaluation"]);
      assert.equal(
        joined.some(
          (event) =>
            event.name === "ui.result.committed" &&
            event.render_stage === "stdout_drain",
        ),
        true,
      );
      console.log(
        JSON.stringify({
          kind: "stock",
          build,
          runtime: Bun.version,
          requestedPort: 0,
          port: endpoint.port,
          spans,
          stdout: 1,
        }),
      );
    } finally {
      sync.stop();
      await sync.done;
    }
  } finally {
    await server.stop();
  }
}
