import assert from "node:assert/strict";
import { join } from "node:path";
import { TaskId } from "@todo/domain";
import { openStore } from "@todo/store";
import { Effect } from "effect";
import { feedHttp } from "./feed-runtime-http.ts";
import { setupFeed, work } from "./feed-store.ts";
import { type Frame, streamReader } from "./feed-wire.ts";

// Test-only: this marker and the gate below exist in this fixture and in no
// product build; packaged-stream-cut.test.ts searches the server for them.
const gateMarker = "p1-4168fe50-test-only-stream-cut-gate";
const [, , directory, mode] = process.argv;
if (!directory) throw new Error("Expected fixture scratch directory");
if (mode !== "events-held" && mode !== "patches-held" && mode !== "rows-order")
  throw new Error("Expected a stream cut mode");

type Reader = ReturnType<typeof streamReader>;

/**
 * Lets `frames` frames of one response through, then holds the server's next
 * read of its own stream until `release()`. What the stream has prepared and not
 * yet delivered stays prepared across whatever commits in between.
 */
function hold(response: Response, frames: number) {
  const gate = Promise.withResolvers<void>();
  const upstream = response.body?.getReader();
  assert(upstream, "Expected a stream body");
  const decoder = new TextDecoder();
  let passed = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        if (passed >= frames) await gate.promise;
        const chunk = await upstream.read();
        if (chunk.done) {
          controller.close();
          return;
        }
        passed +=
          decoder.decode(chunk.value, { stream: true }).split("\n\n").length -
          1;
        controller.enqueue(chunk.value);
      },
      cancel: (reason) => upstream.cancel(reason),
    },
    { highWaterMark: 0 },
  );
  return {
    response: new Response(body, {
      status: response.status,
      headers: response.headers,
    }),
    release: () => gate.resolve(),
  };
}

const summary = (frame: Frame) => {
  const data = JSON.parse(frame.data);
  switch (frame.event) {
    case "operation":
      return {
        event: frame.event,
        id: frame.id,
        kind: data.event.kind,
        profile: data.profile,
      };
    case "patch":
      return { event: frame.event, seq: data.through.seq };
    case "reset":
      return { event: frame.event, reason: data.reason };
    case "effect/http-api/stream/failure": {
      const { generated_at: _, ...error } = data[0].error;
      return { event: frame.event, error };
    }
    default:
      return { event: frame.event };
  }
};

const within = <A>(promise: Promise<A>, what: string) =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      AbortSignal.timeout(8000).addEventListener(
        "abort",
        () => reject(new Error(`${what} did not finish`)),
        { once: true },
      );
    }),
  ]);

async function drain(reader: Reader, what: string) {
  const frames: Frame[] = [];
  for (;;) {
    const next = await within(reader.next(), what);
    if (!next) return frames;
    frames.push(next);
  }
}

async function take(reader: Reader, count: number) {
  const frames: Frame[] = [];
  while (frames.length < count)
    frames.push(await within(reader.frame(), "A stream frame"));
  return frames;
}

await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const store = yield* openStore({
        path: join(directory, "todo.db"),
        walByteLimit: 64 * 1024 * 1024,
      });
      const fixture = yield* Effect.promise(() => setupFeed(store));
      const http = yield* feedHttp(store, fixture);
      const gates = new Map<string, ReturnType<typeof hold>["release"]>();
      const gateKey = (path: string, credential: string) =>
        `${path}|${credential}`;
      let armed: { key: string; frames: number } | undefined;
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        async fetch(request) {
          const response = await http.handle(request);
          const key = gateKey(
            new URL(request.url).pathname,
            request.headers.get("authorization")?.slice("Bearer ".length) ?? "",
          );
          if (armed?.key !== key || !response.body) return response;
          const held = hold(response, armed.frames);
          gates.set(key, held.release);
          armed = undefined;
          return held.response;
        },
      });
      const base = `http://127.0.0.1:${server.port}`;
      console.log(JSON.stringify({ gateMarker, port: server.port }));

      const call = async <Body>(
        method: string,
        route: string,
        credential: string,
        payload?: object,
      ) => {
        const reply = await fetch(base + route, {
          method,
          headers: {
            authorization: `Bearer ${credential}`,
            ...(payload === undefined
              ? {}
              : { "content-type": "application/json" }),
          },
          ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
          signal: AbortSignal.timeout(7000),
        });
        return { status: reply.status, body: (await reply.json()) as Body };
      };
      const open = async (
        path: string,
        credential: string,
        gate?: { frames: number },
      ) => {
        if (gate)
          armed = { key: gateKey(path, credential), frames: gate.frames };
        const response = await fetch(base + path, {
          headers: {
            authorization: `Bearer ${credential}`,
            accept: "text/event-stream",
          },
          signal: AbortSignal.timeout(20_000),
        });
        assert.equal(armed, undefined, "The gate was not taken");
        return streamReader(response);
      };
      const rowsAfter = (seq: number) =>
        store.readCut((reader) =>
          reader.all(
            `SELECT seq, actor, profile, outcome, reason,
               json_extract(event, '$.kind') AS kind,
               json_extract(event, '$.action') AS action,
               json_extract(event, '$.detail') AS detail
             FROM op_log WHERE seq > ? ORDER BY seq`,
            seq,
          ),
        ).value;
      const maxSeq = () => store.readCut(() => null).marker.seq;
      const creates = async (ids: readonly string[]) => {
        const seqs: number[] = [];
        for (const id of ids) {
          const done = await http.command({
            kind: "CreateTask",
            id: TaskId.make(id),
            title: `Task ${id}`,
          });
          seqs.push(done.position.seq);
        }
        return seqs;
      };
      const deletion = async () => {
        const { status, body } = await call<{
          operation_position: { seq: number };
        }>("DELETE", `/profiles/${work}`, fixture.credential, {
          with_tasks: true,
          dry_run: false,
        });
        assert.equal(status, 200, JSON.stringify(body));
        return body;
      };
      const credentials = () =>
        store.readCut((reader) =>
          reader.all("SELECT id, kind, name FROM credentials ORDER BY kind"),
        ).value;

      yield* Effect.promise(async () => {
        const scoped = fixture.token("scoped-reader", work);
        const facts: Record<string, unknown> = { mode };
        try {
          if (mode === "events-held") {
            // The scoped stream has `ready` and one operation; the rest of its page is
            // prepared and undelivered when the deletion commits.
            const taskSeqs = await creates(["t1", "t2", "t3"]);
            const cut = maxSeq();
            const events = `/profiles/${work}/events`;
            const owner = await open(events, fixture.credential);
            const ownerFrames = drain(owner, "The Owner stream");
            void ownerFrames.catch(() => undefined);
            const reader = await open(events, scoped.credential, { frames: 2 });
            const before = await take(reader, 2);
            const report = await deletion();
            const ownerAfter = await ownerFrames;
            const rowsBeforeRelease = rowsAfter(report.operation_position.seq);
            gates.get(gateKey(events, scoped.credential))?.();
            const scopedAfter = await drain(reader, "The held scoped stream");
            Object.assign(facts, {
              taskSeqs,
              cut,
              tokenId: scoped.id,
              credentials: credentials(),
              deletedAt: report.operation_position.seq,
              scopedBefore: before.map(summary),
              scopedAfter: scopedAfter.map(summary),
              owner: ownerAfter.map(summary),
              rowsBeforeRelease,
              rows: rowsAfter(report.operation_position.seq),
            });
          } else if (mode === "patches-held") {
            await creates(["seed"]);
            const patches = `/profiles/${work}/patches`;
            const owner = await open(patches, fixture.credential);
            const reader = await open(patches, scoped.credential, {
              frames: 2,
            });
            const bootstrap = await take(reader, 1);
            const ownerBootstrap = await take(owner, 1);
            // Three commits, one wake: the scoped feed prepares one page of three.
            const taskSeqs = await creates(["p1", "p2", "p3"]);
            http.wake.signal();
            const first = await take(reader, 1);
            const ownerPatches = await take(owner, 3);
            const report = await deletion();
            const ownerAfter = await drain(owner, "The Owner Patch stream");
            gates.get(gateKey(patches, scoped.credential))?.();
            const scopedAfter = await drain(
              reader,
              "The held scoped Patch stream",
            );
            Object.assign(facts, {
              taskSeqs,
              tokenId: scoped.id,
              deletedAt: report.operation_position.seq,
              scopedBefore: [...bootstrap, ...first].map(summary),
              scopedAfter: scopedAfter.map(summary),
              owner: [...ownerBootstrap, ...ownerPatches, ...ownerAfter].map(
                summary,
              ),
              rows: rowsAfter(report.operation_position.seq),
            });
          } else {
            // Nothing is held: the order candidate 15 writes, from the same two streams.
            await creates(["t1", "t2", "t3"]);
            const events = `/profiles/${work}/events`;
            // The Token's stream opens first, as in SURFACES' probe.
            const reader = await open(events, scoped.credential);
            const scopedFrames = drain(reader, "The scoped stream");
            void scopedFrames.catch(() => undefined);
            const owner = await open(events, fixture.credential);
            const ownerFrames = drain(owner, "The Owner stream");
            void ownerFrames.catch(() => undefined);
            await Bun.sleep(400);
            const report = await deletion();
            const ownerAfter = await ownerFrames;
            const scopedAfter = await scopedFrames;
            const afterCut = maxSeq();
            const read = await call<{ message: string }>(
              "GET",
              `/profiles/${work}/tasks`,
              scoped.credential,
            );
            Object.assign(facts, {
              tokenId: scoped.id,
              credentials: credentials(),
              deletedAt: report.operation_position.seq,
              afterCut,
              scoped: scopedAfter.map(summary),
              owner: ownerAfter.map(summary),
              read: { status: read.status, message: read.body.message },
              rows: rowsAfter(report.operation_position.seq),
            });
          }
          console.log(JSON.stringify(facts));
        } finally {
          for (const release of gates.values()) release();
          http.close();
          await server.stop(true);
        }
      });
    }),
  ),
);
