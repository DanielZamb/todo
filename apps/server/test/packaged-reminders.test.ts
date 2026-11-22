import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { OpLogEntry } from "@todo/contract";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import { legacy, streamReader, streamRequest } from "./fixtures/feed-wire.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const profile = "/profiles/default";
const readHistory = Schema.decodeUnknownSync(Schema.Array(OpLogEntry));
// The job looks every second, so a reminder is a few ticks away at most.
const bound = 6_000;

async function until<A>(look: () => Promise<A | undefined>) {
  const deadline = Date.now() + bound;
  for (;;) {
    const found = await look();
    if (found !== undefined) return found;
    if (Date.now() > deadline) throw new Error("Not seen within the bound");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// The compiled server runs its own jobs on the real clock. Nothing here sleeps
// for a fixed time: the History and the open event stream are watched for the
// event itself, within a bound.
describe.skipIf(!binary)("packaged reminders", () => {
  // The bound is 6 s, so the test must outlive it: vitest's default is 5 s.
  it("reminds a Task whose due Instant has already passed, once, with the next write one position later and the event on an open stream", {
    timeout: 20_000,
  }, async () => {
    const root = createScratchDirectory("m67-reminders-");
    const server = launchServer(binary, root.path);
    try {
      const { port } = await server.ready;
      const http = caller(port);
      const passphrase = "isolated-reminders-passphrase";
      await provision(join(root.path, ".todo", "todo.db.sock"), {
        kind: "init",
        profile: "default",
        passphrase,
      });
      const owner = await http.login(passphrase);
      const doomed = await http.write("POST", `${profile}/tasks`, {
        title: "Doomed",
      });
      // A stream opened after that write sees only what follows it.
      const reader = streamReader(
        await fetch(
          streamRequest(
            `http://127.0.0.1:${port}${profile}/events`,
            owner,
            { "last-event-id": String(doomed.operation_position?.seq) },
            AbortSignal.timeout(bound + 2_000),
          ),
        ),
      );
      expect(await legacy(reader)).toMatchObject({ event: "ready" });

      // 2026-11-21T00:05:00+14:00 in Kiritimati is 2026-11-20T10:05:00Z: past.
      const added = await http.write("POST", `${profile}/tasks`, {
        title: "Due today",
        due_at: {
          kind: "instant",
          utc: "2026-11-20T10:05:00Z",
          time_zone: "Pacific/Kiritimati",
        },
      });
      expect(added).toMatchObject({ version: 1, status: "open" });

      // The client event: the Add, then the reminder, in that order.
      const kinds: string[] = [];
      const reminded = await (async () => {
        for (;;) {
          const frame = await legacy(reader);
          if (frame.event !== "operation") continue;
          kinds.push(frame.data.event.kind);
          if (frame.data.event.kind === "ReminderFired") return frame.data;
        }
      })();
      expect(kinds).toEqual(["TaskCreated", "ReminderFired"]);
      expect(reminded).toMatchObject({
        actor: "scheduler",
        profile: "default",
        outcome: "committed",
        event: {
          kind: "ReminderFired",
          entity_version: 1,
          task_id: added.id,
          due_at: "2026-11-20T10:05:00.000Z",
          task_version: added.version,
          title: "Due today",
        },
      });
      expect(reminded.seq).toBe((added.operation_position?.seq ?? 0) + 1);

      // The History of the Task holds the same row, once, by the scheduler.
      const history = await until(async () => {
        const entries = readHistory(
          (await http.call("GET", `${profile}/tasks/${added.id}/history`, 200))
            .body,
        );
        return entries.some(({ event }) => event.kind === "ReminderFired")
          ? entries
          : undefined;
      });
      expect(
        history
          .filter(({ event }) => event.kind === "ReminderFired")
          .map(({ seq, actor, outcome }) => ({ seq, actor, outcome })),
      ).toEqual([
        { seq: reminded.seq, actor: "scheduler", outcome: "committed" },
      ]);

      // The next write lands one position after the reminder.
      const removed = await http.write(
        "DELETE",
        `${profile}/tasks/${doomed.id}?from_version=1`,
      );
      expect(removed.operation_position?.seq).toBe(reminded.seq + 1);
      await reader.cancel();
    } finally {
      try {
        expect((await server.stop()).stderr).toBe("");
      } finally {
        root.remove();
      }
    }
  });
});
