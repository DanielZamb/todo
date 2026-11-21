import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createClient, type SpanObserver } from "@todo/client-core";
import { provision } from "./discover-http.ts";
import { work } from "./feed-store.ts";
import { streamRequest } from "./feed-wire.ts";
import { launchServer } from "./packaged-process.ts";
import { compareCut, fullCut, publicReader } from "./patch-property-client.ts";

export async function liveClient(
  root: string,
  binary: string,
  observe: SpanObserver,
) {
  const home = join(root, "l");
  mkdirSync(home, { mode: 0o700 });
  const database = join(home, "db");
  const server = launchServer(binary, home, { TODO_DB: database });
  try {
    const { port, engine, build } = await server.ready;
    assert(port > 0 && port !== 4310 && port !== 14310);
    assert.equal(engine.version, "3.54.1");
    const baseUrl = `http://127.0.0.1:${port}`;
    const passphrase = "scratch M3-7 packaged owner";
    assert.deepEqual(
      await provision(`${database}.sock`, {
        kind: "init",
        profile: work,
        passphrase,
      }),
      {
        kind: "initialized",
        operation_position: { generation: "initial", seq: 1 },
      },
    );
    const session = await createClient({ baseUrl })
      .setScope({ credential: null, profile: null })
      .request((api) => api.signIn.signIn({ payload: { passphrase } }));
    const client = publicReader({
      baseUrl,
      credential: session.credential,
      observe,
    });
    try {
      await client.waitFor(
        () => client.publications.length === 1,
        "packaged Bootstrap",
      );
      assert.equal(client.sync.getSnapshot()?.tasks.size, 0);
      const scope = client.sync.getScope();
      assert(scope);
      const written = await scope.request((api, profile) =>
        api.tasks.create({
          params: { profile },
          payload: { title: "Packaged public client", energy: 3 },
        }),
      );
      await client.waitFor(
        () => client.publications.length === 2,
        "packaged Patch",
      );
      const observed = client.sync.getSnapshot();
      assert(observed);
      assert.deepEqual(observed.through, written.operation_position);
      assert.equal(observed.tasks.get(written.id)?.version, 1);
      assert.deepEqual(observed.graph.get(written.id), {
        task_id: written.id,
        ready: true,
        blocked: false,
        open_blocker_count: 0,
        remaining_energy: { energy: 3, unweighted: 0 },
      });
      assert.equal(observed.catalog.counts.all, 1);
      const fresh = await fullCut(
        {
          response: (_kind, credential, _headers, _profile, signal) =>
            fetch(
              streamRequest(
                `${baseUrl}/profiles/work/patches`,
                credential,
                {},
                signal,
              ),
            ),
        },
        session.credential,
      );
      const { now, ...clock } = fresh.value.view_clock;
      assert(now >= observed.view_clock.now);
      // The stock process samples wall time for each request. Fixed-clock parity
      // is exercised in the deterministic cases.
      compareCut(
        observed,
        {
          ...fresh.value,
          view_clock: { ...clock, now: observed.view_clock.now },
        },
        "packaged common cut",
      );
      return {
        case: "live",
        build,
        engine: engine.version,
        requestedPort: 0,
        port,
        pid: server.child.pid,
        through: observed.through.seq,
      };
    } finally {
      await client.stop();
    }
  } finally {
    const end = await server.stop();
    console.log(
      JSON.stringify({
        case: "live-exit",
        pid: server.child.pid,
        code: end.code,
        signal: end.signal,
      }),
    );
  }
}
