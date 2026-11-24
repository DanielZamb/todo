import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { reply } from "../../../packages/client-core/test/intent-fixture.ts";
import {
  frame,
  full,
  home,
  notFound,
  openFeed,
  reset,
  task,
  unauthorized,
  work,
} from "../../../packages/client-core/test/sync-fixture.ts";

const database = process.env.TODO_DB;
const scratchHome = process.env.HOME;
assert.ok(database && scratchHome && process.env.TODO_PORT === "0");
await writeFile(database, "controlled database identity", { flag: "wx" });
const controlledToken = `tok_${randomBytes(32).toString("hex")}`;
await writeFile(
  join(scratchHome, "auth-input.json"),
  JSON.stringify({ token: controlledToken }),
  { mode: 0o600, flag: "wx" },
);

const counts = {
  socketReads: 0,
  directoriesA: 0,
  directoriesB: 0,
  oldFeedsClosed: 0,
  writeDispatchesA: 0,
  writeDispatchesB: 0,
  writeClosed: 0,
  uploads: 0,
  profileProbeNotFound: 0,
  heldHome: 0,
  heldHomeClosed: 0,
  lateBootstrapAttempt: 0,
  bHistory: 0,
  heldHistory: 0,
  heldHistoryClosed: 0,
  lateHistoryAttempt: 0,
};
const summary = (profile: typeof work) => ({
  ...profile,
  name: "Shared",
  open_task_count: 1,
  inbox_task_count: 0,
  visible_task_count: 1,
});
const encode = (value: unknown) =>
  Response.json(value, { headers: { "X-Todo-Contract-Major": "1" } });
const workProfile = { ...work, name: "Shared" };
const homeProfile = { ...home, name: "Shared" };
const homePath = `/profiles/${home.id}`;
const draftPath = `${homePath}/tasks/draft`;
const otherPath = `${homePath}/tasks/other/history/with-actors`;
const otherHistory = {
  seq: 24,
  actor: "scratch-author",
  actor_kind: "unknown",
  profile: home.id,
  from_version: 1,
  to_version: null,
  outcome: "rejected",
  reason: "A controlled refusal",
  event: {
    kind: "TaskAttemptRejected",
    entity_version: 1,
    occurred_at: "2026-11-21T12:00:00Z",
    attempted_kind: "TaskEdited",
    task_id: "other",
    violations: [],
  },
};
let hiddenWork = false;
let anyHome = false;
let dropDirectory = false;
let holdHistory = false;
let failOtherHistory = true;
let advertisedPort: number;
let aWork: ReturnType<typeof openFeed> | undefined;
let releaseHome: (() => void) | undefined;
let releaseHistory: (() => void) | undefined;

function withPeer(name: "A" | "B") {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request, server) {
      const path = new URL(request.url).pathname;
      if (path === "/fixture/census") return encode(counts);
      if (path.startsWith("/fixture/") && request.method === "POST") {
        switch (path) {
          case "/fixture/bootstrap-release":
            releaseHome?.();
            break;
          case "/fixture/delete-work":
            hiddenWork = true;
            aWork?.send(reset("scope_changed"));
            break;
          case "/fixture/select-b":
            assert.ok(b.port);
            advertisedPort = b.port;
            break;
          case "/fixture/hold-history":
            holdHistory = true;
            break;
          case "/fixture/history-release":
            releaseHistory?.();
            break;
          case "/fixture/drop-directory":
            dropDirectory = true;
            break;
        }
        return encode(counts);
      }
      if (request.headers.get("authorization") !== `Bearer ${controlledToken}`)
        return unauthorized();
      if (
        request.headers.has("origin") ||
        request.headers.has("sec-fetch-site")
      )
        throw new Error("Browser headers reached the controlled service.");
      if (path === "/profiles") {
        if (name === "A") counts.directoriesA++;
        else counts.directoriesB++;
        if (dropDirectory) {
          dropDirectory = false;
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("["));
                setTimeout(
                  () =>
                    controller.error(
                      new Error("Controlled directory interruption."),
                    ),
                  20,
                );
              },
            }),
            {
              headers: {
                "Content-Type": "application/json",
                "X-Todo-Contract-Major": "1",
              },
            },
          );
        }
        return encode(
          name === "B" || hiddenWork
            ? [summary(home)]
            : [summary(work), summary(home)],
        );
      }
      if (path === "/profiles/work/patches" && name === "A") {
        if (hiddenWork) {
          counts.profileProbeNotFound++;
          return notFound();
        }
        server.timeout(request, 0);
        aWork = openFeed(
          frame(
            full({
              profile: workProfile,
              cursor: "a-work",
              tasks: [
                task("work-task", work.id, {
                  title: "Authorized Work before switch",
                }),
              ],
            }),
          ),
        );
        return aWork.respond();
      }
      if (path === `${homePath}/patches`) {
        server.timeout(request, 0);
        const nextHome = (title: string) =>
          frame(
            full({
              profile: homeProfile,
              cursor: `${name}-home`,
              tasks: [
                task("draft", home.id, { title }),
                ...(name === "B"
                  ? [task("other", home.id, { title: "Controlled other Task" })]
                  : []),
              ],
              generation: "G",
              seq: 11,
            }),
          );
        if (name === "A" && !anyHome) {
          anyHome = true;
          counts.heldHome++;
          request.signal.addEventListener(
            "abort",
            () => {
              counts.heldHomeClosed++;
            },
            { once: true },
          );
          const held = openFeed();
          releaseHome = () => {
            counts.lateBootstrapAttempt++;
            if (!held.cancelled) held.send(nextHome("Late old Bootstrap Task"));
          };
          return held.respond();
        }
        if (name === "A")
          request.signal.addEventListener(
            "abort",
            () => {
              counts.oldFeedsClosed++;
            },
            { once: true },
          );
        return openFeed(
          nextHome(
            name === "A"
              ? "Same name, replacement Profile"
              : "Authorized Home on new port",
          ),
        ).respond();
      }
      if (path === draftPath && request.method === "PATCH") {
        if (name === "B") {
          counts.writeDispatchesB++;
          return reply(12);
        }
        counts.writeDispatchesA++;
        server.timeout(request, 0);
        return new Promise<Response>((resolve) => {
          request.signal.addEventListener(
            "abort",
            () => {
              counts.writeClosed++;
              resolve(reply(12));
            },
            { once: true },
          );
          void request.arrayBuffer().then(() => {
            counts.uploads++;
          });
        });
      }
      if (path === `${draftPath}/history/with-actors` && name === "B") {
        counts.bHistory++;
        if (!holdHistory) return encode([]);
        holdHistory = false;
        counts.heldHistory++;
        server.timeout(request, 0);
        return new Promise<Response>((resolve) => {
          request.signal.addEventListener(
            "abort",
            () => {
              counts.heldHistoryClosed++;
            },
            { once: true },
          );
          releaseHistory = () => {
            counts.lateHistoryAttempt++;
            resolve(
              encode([
                {
                  ...otherHistory,
                  seq: 23,
                  event: { ...otherHistory.event, task_id: "draft" },
                },
              ]),
            );
          };
        });
      }
      if (path === otherPath && name === "B") {
        if (failOtherHistory) {
          failOtherHistory = false;
          return new Response(null, { status: 503 });
        }
        return encode([otherHistory]);
      }
      return notFound();
    },
    error() {
      return Response.json({ interrupted: true }, { status: 502 });
    },
  });
}

const a = withPeer("A");
const b = withPeer("B");
assert.ok(a.port && b.port && a.port !== b.port);
advertisedPort = a.port;
const socket = createServer({ allowHalfOpen: true }, (peer) => {
  peer.on("error", () => peer.destroy());
  peer.resume();
  peer.on("end", () => {
    counts.socketReads++;
    const json = Buffer.from(
      JSON.stringify({
        kind: "endpoint",
        port: advertisedPort,
        build: "dev",
        contract_major: 1,
      }),
    );
    const frame = Buffer.alloc(4 + json.length);
    frame.writeUInt32BE(json.length);
    json.copy(frame, 4);
    peer.end(frame);
  });
});
socket.listen(`${database}.sock`, () => {
  process.stdout.write(
    JSON.stringify({
      kind: "server-ready",
      state: "ready",
      port: a.port,
      replacementPort: b.port,
    }) + "\n",
  );
});
const stop = () => {
  socket.close();
  void Promise.all([a.stop(true), b.stop(true)]).then(() =>
    process.stdout.write(
      JSON.stringify({ kind: "controlled-census", ...counts }) + "\n",
    ),
  );
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
