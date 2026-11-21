import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { ProfileId } from "@todo/domain";
import type { createClient } from "../src/index.ts";
import { syncCases } from "../test/sync-cases.ts";
import { type BindHost, snapshotWhen } from "../test/sync-fixture.ts";
import { local } from "./real-provisioning.ts";
import { stockProcess } from "./stock-process.ts";

const [mode, selected] = process.argv.slice(2);

if (mode === "stock" || mode === "modern") {
  assert.ok(selected && process.env.HOME);
  const database = join(
    process.env.HOME,
    `stock-${randomUUID().slice(0, 8)}.db`,
  );
  const launch = stockProcess(selected, database);
  try {
    const feedHeaders: (string | null)[] = [];
    const provisioning = local(database, {
      http(request) {
        if (new URL(request.url).pathname === "/profiles/work/patches")
          feedHeaders.push(request.headers.get("Last-Event-ID"));
        return fetch(request);
      },
    });
    const { client, endpoint, health } = await provisioning.connect({
      start: async () => launch,
    });
    const passphrase = "scratch-m3-5";
    await provisioning.initialize({ profile: "work", passphrase });
    const session = await client
      .setScope({ credential: null, profile: null })
      .request((api) => api.signIn.signIn({ payload: { passphrase } }));
    const origin = `http://127.0.0.1:${endpoint.port}`;
    const document = await (await fetch(`${origin}/openapi.json`)).text();
    const manifest: unknown = JSON.parse(document);
    assert.ok(manifest && typeof manifest === "object" && "paths" in manifest);
    assert.ok(manifest.paths && typeof manifest.paths === "object");
    const methods = new Set(["get", "post", "patch", "put", "delete"]);
    const operations = Object.values(manifest.paths).flatMap((path) => {
      assert.ok(path && typeof path === "object");
      return Object.keys(path).filter((method) => methods.has(method));
    });
    const stock = {
      stockBuild: endpoint.build,
      requestedPort: 0,
      port: endpoint.port,
      operations: operations.length,
    };
    if (mode === "stock") {
      assert.equal(operations.length, 13);
      const missing = await fetch(`${origin}/profiles/work/patches`, {
        headers: { Authorization: `Bearer ${session.credential}` },
      });
      assert.equal(missing.status, 404);
      console.log(JSON.stringify({ ...stock, patchStatus: missing.status }));
    } else {
      assert.equal(operations.length, 15);
      const bytes = Buffer.byteLength(document);
      const sha256 = createHash("sha256").update(document).digest("hex");
      assert.equal(bytes, 1_109_477);
      assert.equal(
        sha256,
        "78bc486c80a6d1588225aa14277f7f815f735539b774f16e611bd1b2e8ea5cac",
      );
      assert.equal(
        health.contract,
        "ee39e4271b35f719d6da5b17c431fdc4704a4c65b9a156d80fec9578f92bcd0e",
      );
      const through = await exerciseStockPatch(client, session.credential);
      assert.deepEqual(feedHeaders, [null]);
      console.log(
        JSON.stringify({
          ...stock,
          bytes,
          documentSha256: sha256,
          contract: health.contract,
          subscriptions: feedHeaders.length,
          through,
        }),
      );
    }
  } finally {
    await launch.stop();
  }
} else {
  assert.ok(mode === "controlled" || mode === "loopback");
  const cases = Object.entries(syncCases).filter(
    ([name]) => !selected || name === selected,
  );
  assert.ok(cases.length > 0);
  for (const [name, run] of cases) {
    const servers: ReturnType<typeof Bun.serve>[] = [];
    const bind: BindHost | undefined =
      mode === "loopback"
        ? (host) => {
            const server = Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch: host,
            });
            servers.push(server);
            assert.ok(
              server.port && server.port !== 4310 && server.port !== 14310,
            );
            console.log(
              JSON.stringify({
                case: name,
                requestedPort: 0,
                port: server.port,
              }),
            );
            return { baseUrl: server.url };
          }
        : undefined;
    try {
      await run(assert.deepStrictEqual, bind);
      console.log(JSON.stringify({ case: name, transport: mode, exit: 0 }));
    } catch (error) {
      console.error(JSON.stringify({ case: name, transport: mode, exit: 1 }));
      throw error;
    } finally {
      await Promise.all(servers.map((server) => server.stop(true)));
    }
  }
}

async function exerciseStockPatch(
  client: ReturnType<typeof createClient>,
  credential: string,
) {
  const sync = client.syncProfile({
    profile: ProfileId.make("work"),
    credential,
  });
  try {
    const initial = await snapshotWhen(sync, () => true);
    assert.equal(initial.tasks.size, 0);
    const scope = sync.getScope();
    assert.ok(scope);
    const write = await scope.request((api, profile) =>
      api.tasks.create({
        params: { profile },
        payload: { title: "Stock Patch receipt" },
      }),
    );
    const next = await snapshotWhen(sync, (view) => view.tasks.has(write.id));
    assert.equal(next.tasks.get(write.id)?.title, "Stock Patch receipt");
    assert.equal(next.graph.get(write.id)?.ready, true);
    assert.equal(next.catalog.counts.all, 1);
    assert.deepEqual(next.through, write.operation_position);
    assert.equal(next.through.generation, "initial");
    assert.ok(next.through.seq > initial.through.seq);
    assert.notEqual(next.cursor, initial.cursor);
    return next.through;
  } finally {
    sync.stop();
    await sync.done;
  }
}
