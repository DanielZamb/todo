import assert from "node:assert/strict";
import { rename, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import {
  createClient,
  type ProfileSync,
  RequestNotSent,
} from "@todo/client-core";
import { untilAborted } from "../../../harness/src/process-group.ts";
import {
  submit,
  target,
} from "../../../packages/client-core/test/intent-fixture.ts";
import {
  snapshotAt,
  work,
} from "../../../packages/client-core/test/sync-fixture.ts";
import type { DesktopBridge, DesktopEndpoint } from "../desktop/bridge.ts";
import { desktopTransport } from "../desktop/endpoint.ts";
import { createDesktopHttpHost } from "../desktop/http-host.ts";
import { reconnectPeer } from "./reconnect-peer.ts";

const home = process.env.HOME;
assert.ok(home && process.env.TODO_PORT === "0");
const database = join(home, "t.db");
await writeFile(database, "controlled database file identity", { flag: "wx" });
const report = (fields: Record<string, unknown>) =>
  process.stdout.write(`${JSON.stringify(fields)}\n`);

const first = await reconnectPeer("A");
let second: Awaited<ReturnType<typeof reconnectPeer>> | undefined;
try {
  second = await reconnectPeer("B");
  assert.notEqual(first.port, second.port);
  report({
    kind: "owned-peers",
    requestedPorts: [0, 0],
    ports: [first.port, second.port],
  });
  const selected = second;
  let advertisedPort = first.port;
  let socketReads = 0;
  const socket = createServer({ allowHalfOpen: true }, (peer) => {
    peer.on("error", () => peer.destroy());
    peer.resume();
    peer.on("end", () => {
      socketReads++;
      const reply = Buffer.from(
        JSON.stringify({
          kind: "endpoint",
          port: advertisedPort,
          build: "dev",
          contract_major: 1,
        }),
      );
      const frame = Buffer.alloc(4 + reply.byteLength);
      frame.writeUInt32BE(reply.byteLength);
      reply.copy(frame, 4);
      peer.end(frame);
    });
  });
  await new Promise<void>((resolve, reject) => {
    socket.once("error", reject);
    socket.listen(`${database}.sock`, resolve);
  });

  const transport = desktopTransport(database);
  const signal = AbortSignal.timeout(12_000);
  const reads = new Map<string, number>();
  const streams = new Set<string>();
  const opens: Array<{ method: string; path: string; headers: string[] }> = [];
  const pendingRead = Promise.withResolvers<void>();
  const bridge: DesktopBridge = {
    endpoint: () => transport.discover(signal),
    credential: {
      read: async () => null,
      store: async () => {},
      clear: async () => {},
    },
    copyText: async () => {},
    setCompact: async () => {},
    http: {
      open(request) {
        opens.push({
          method: request.method,
          path: request.path,
          headers: request.headers.map(([name]) => name),
        });
        if (request.path.endsWith("/patches")) streams.add(request.id);
        return transport.http.open(request);
      },
      read(exchange) {
        if (streams.has(exchange.id)) {
          const count = (reads.get(exchange.id) ?? 0) + 1;
          reads.set(exchange.id, count);
          if (count > 1) pendingRead.resolve();
        }
        return transport.http.read(exchange);
      },
      cancel: async (exchange) => transport.http.cancel(exchange),
    },
  };
  function caller(endpoint: DesktopEndpoint) {
    const http = createDesktopHttpHost(bridge, endpoint);
    const client = createClient({ baseUrl: endpoint.origin, http });
    async function health() {
      const { contract } = await client
        .setScope({ credential: null, profile: null })
        .request((api) => api.system.health(), { signal });
      return contract;
    }
    return { http, client, health };
  }

  let syncA: ProfileSync | undefined;
  let syncB: ProfileSync | undefined;
  let phase = "read A socket";
  try {
    const oldPin = await bridge.endpoint();
    assert.equal(oldPin.origin, first.origin);
    const previous = caller(oldPin);
    phase = "read A health";
    assert.equal(await previous.health(), "fixture-A");
    phase = "decode A Bootstrap";
    const previousSync = previous.client.syncProfile({
      profile: work.id,
      credential: "fixture-session",
    });
    syncA = previousSync;
    assert.equal(
      (await untilAborted(signal, () => snapshotAt(previousSync, "peer-A")))
        .through.seq,
      7,
    );
    phase = "wait for pending A SSE read";
    await untilAborted(signal, () => pendingRead.promise);
    phase = "wait for A write dispatch";
    const intent = submit(syncA);
    assert.deepEqual(syncA.getPendingIntents(), [
      { id: intent.id, task: target },
    ]);
    await untilAborted(signal, () =>
      Promise.race([
        first.writing,
        intent.result.then((outcome) =>
          assert.fail(
            `The Intent settled before dispatch: ${JSON.stringify(outcome)}`,
          ),
        ),
      ]),
    );

    phase = "discover B and retire A";
    advertisedPort = selected.port;
    const currentPin = await bridge.endpoint();
    report({
      kind: "reread",
      advertisedPort,
      returnedOrigin: currentPin.origin,
      socketReads,
    });
    assert.equal(
      currentPin.origin,
      selected.origin,
      "Socket rediscovery did not publish peer B",
    );
    assert.notEqual(currentPin.pin, oldPin.pin);
    assert.ok(oldPin.databaseIdentity);
    assert.equal(currentPin.databaseIdentity, oldPin.databaseIdentity);
    assert.equal(socketReads, 2);
    await untilAborted(signal, () =>
      Promise.all([first.feedClosed, first.writeClosed]),
    );
    const outcome = await untilAborted(signal, () => intent.result);
    assert.equal(outcome.kind, "unknown");
    assert.equal(outcome.code, "write_outcome_unknown");
    assert.deepEqual(outcome.recovery, { kind: "history", task: target });
    assert.deepEqual(syncA.getPendingIntents(), []);

    syncA.stop();
    await syncA.done;
    assert.deepEqual(await bridge.endpoint(), currentPin);
    assert.equal(socketReads, 3);
    const next = caller(currentPin);
    assert.equal(await next.health(), "fixture-B");
    const nextSync = next.client.syncProfile({
      profile: work.id,
      credential: "fixture-session",
    });
    syncB = nextSync;
    assert.equal(
      (await untilAborted(signal, () => snapshotAt(nextSync, "peer-B"))).through
        .seq,
      7,
    );
    await assert.rejects(
      previous.http(new Request(`${first.origin}/health`)),
      RequestNotSent,
    );

    advertisedPort = first.port;
    const nextPin = await bridge.endpoint();
    assert.equal(nextPin.origin, first.origin);
    assert.notEqual(nextPin.pin, oldPin.pin);
    assert.equal(socketReads, 4);
    await untilAborted(signal, () => selected.feedClosed);
    await assert.rejects(
      previous.http(new Request(`${first.origin}/health`)),
      RequestNotSent,
    );

    phase = "replace database file at the same endpoint";
    const staged = join(home, "replacement.db");
    await writeFile(staged, "different controlled database identity", {
      flag: "wx",
    });
    await rename(staged, database);
    const replacedFile = await bridge.endpoint();
    assert.equal(replacedFile.origin, nextPin.origin);
    assert.notEqual(
      replacedFile.pin,
      nextPin.pin,
      "A replaced database at the same port needs a fresh pin",
    );
    assert.notEqual(replacedFile.databaseIdentity, nextPin.databaseIdentity);
    assert.equal(socketReads, 5);

    assert.deepEqual(first.requests, [
      "GET /health",
      "GET /profiles/work/patches",
      "PATCH /profiles/work/tasks/draft",
    ]);
    assert.deepEqual(selected.requests, [
      "GET /health",
      "GET /profiles/work/patches",
    ]);
    report({
      kind: "reconnect-proved",
      socketReads,
      oldFeedClosed: true,
      replacementFeedClosed: true,
      outcome: outcome.code,
      dispatches: 1,
      changedFileAtSamePort: true,
      requests: { A: first.requests, B: selected.requests },
    });
  } catch (error) {
    report({
      kind: "proof-stage",
      phase,
      socketReads,
      reads: [...reads.values()],
      opens,
      requests: { A: first.requests, B: selected.requests },
    });
    throw error;
  } finally {
    syncA?.stop();
    syncB?.stop();
    transport.http.close();
    await Promise.allSettled([syncA?.done, syncB?.done]);
    await new Promise<void>((resolve, reject) =>
      socket.close((error) => (error ? reject(error) : resolve())),
    );
  }
} finally {
  await Promise.all([first.close(), second?.close()]);
  report({ kind: "peers-closed" });
}
