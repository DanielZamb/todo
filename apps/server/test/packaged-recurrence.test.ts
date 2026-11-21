import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { OpLogEntry, TaskRead } from "@todo/contract";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const profile = "/profiles/default";
const date = (date: string) => ({ kind: "date", date });
const instant = (utc: string) => ({
  kind: "instant",
  utc,
  time_zone: "America/New_York",
});
const recurrence = {
  dtstart: instant("2026-03-07T14:00:00Z"),
  rrule: "FREQ=DAILY;COUNT=4",
  exdate: [instant("2026-03-09T13:00:00Z")],
};
const readHistory = Schema.decodeUnknownSync(Schema.Array(OpLogEntry));
const readTasks = Schema.decodeUnknownSync(Schema.Array(TaskRead));

async function useServer(
  run: (http: ReturnType<typeof caller>) => Promise<void>,
) {
  const root = createScratchDirectory("m54-http-");
  const server = launchServer(binary, root.path);
  try {
    const { port } = await server.ready;
    const http = caller(port);
    const passphrase = "isolated-recurrence-passphrase";
    await provision(join(root.path, ".todo", "todo.db.sock"), {
      kind: "init",
      profile: "default",
      passphrase,
    });
    await http.login(passphrase);
    await run(http);
  } finally {
    try {
      expect((await server.stop()).stderr).toBe("");
    } finally {
      root.remove();
    }
  }
}

const taskPath = (id: string) => `${profile}/tasks/${id}`;

async function tasks(http: ReturnType<typeof caller>) {
  return readTasks((await http.call("GET", `${profile}/tasks`, 200)).body);
}

async function history(http: ReturnType<typeof caller>, id: string) {
  return readHistory(
    (await http.call("GET", `${taskPath(id)}/history`, 200)).body,
  );
}

describe.skipIf(!binary)("packaged recurrence HTTP", () => {
  it("records Series edits and successor facts in the same committed operations", async () => {
    await useServer(async (http) => {
      const first = await http.write("POST", `${profile}/series`, {
        task: { title: "Check recurrence", external_id: "first-only" },
        recurrence,
      });
      expect(first).toMatchObject({
        version: 1,
        status: "open",
        scheduled_at: recurrence.dtstart,
        occurrence: { date: "2026-03-07", time: recurrence.dtstart },
      });
      const path = taskPath(first.id);
      const edited = await http.write("PATCH", `${path}/series`, {
        from_version: 1,
        changes: { title: "Edited recurrence" },
        recurrence,
      });
      expect(edited).toMatchObject({
        version: 2,
        title: "Edited recurrence",
        occurrence: first.occurrence,
      });
      const finished = await http.write("POST", `${path}/transition`, {
        from_version: 2,
        action: "complete",
      });
      const current = await tasks(http);
      const next = current.find(({ id }) => id !== first.id);
      expect(current).toHaveLength(2);
      expect(next).toMatchObject({
        version: 1,
        status: "open",
        title: "Edited recurrence",
        occurrence: {
          series_id: first.occurrence?.series_id,
          date: "2026-03-08",
          time: instant("2026-03-08T13:00:00Z"),
        },
        created_at: finished.completed_at,
        updated_at: finished.updated_at,
      });
      expect(next).not.toHaveProperty("external_id");
      if (!next) throw new Error("Missing successor");
      const reopened = await http.write("POST", `${path}/transition`, {
        from_version: 3,
        action: "reopen",
      });
      expect(reopened).toMatchObject({
        version: 4,
        occurrence: first.occurrence,
        completed_at: null,
      });
      await http.write("POST", `${path}/transition`, {
        from_version: 4,
        action: "complete",
      });
      expect((await tasks(http)).map(({ id }) => id).sort()).toEqual(
        [first.id, next.id].sort(),
      );
      const skipped = await http.write("POST", `${taskPath(next.id)}/skip`, {
        from_version: 1,
      });
      expect(skipped).toMatchObject({
        version: 2,
        status: "cancelled",
        completed_at: null,
      });
      const last = (await tasks(http)).find(
        ({ id }) => id !== first.id && id !== next.id,
      );
      expect(last).toMatchObject({
        version: 1,
        occurrence: {
          series_id: first.occurrence?.series_id,
          date: "2026-03-10",
          time: instant("2026-03-10T13:00:00Z"),
        },
      });
      if (!last) throw new Error("Missing final Occurrence");
      const cancelled = await http.write(
        "POST",
        `${taskPath(last.id)}/transition`,
        { from_version: 1, action: "cancel" },
      );
      expect(await history(http, first.id)).toMatchObject([
        {
          seq: first.operation_position?.seq,
          event: {
            kind: "TaskCreated",
            task: { id: first.id, row_version: 1 },
            series: {
              id: first.occurrence?.series_id,
              recurrence,
              row_version: 1,
            },
          },
        },
        {
          seq: edited.operation_position?.seq,
          event: {
            kind: "TaskEdited",
            series_before: { row_version: 1 },
            series_after: { row_version: 2 },
          },
        },
        {
          seq: finished.operation_position?.seq,
          event: {
            kind: "TaskCompleted",
            next_occurrences: [
              { id: next.id, row_version: 1, occurrence: next.occurrence },
            ],
          },
        },
        { event: { kind: "TaskReopened" } },
        { event: { kind: "TaskCompleted", next_occurrences: [] } },
      ]);
      expect(await history(http, last.id)).toMatchObject([
        {
          seq: skipped.operation_position?.seq,
          event: {
            kind: "TaskCancelled",
            next_occurrences: [{ id: last.id, row_version: 1 }],
          },
        },
        {
          seq: cancelled.operation_position?.seq,
          event: { kind: "TaskCancelled", next_occurrences: [] },
        },
      ]);
    });
  }, 15_000);

  it("checks authorization, Version, Dependencies and deletion before advancing", async () => {
    await useServer(async (http) => {
      const blocked = await http.write("POST", `${profile}/tasks`, {
        title: "Blocker",
      });
      const initial = await http.write("POST", `${profile}/series`, {
        task: { title: "Blocked Occurrence", depends_on: [blocked.id] },
        recurrence,
      });
      const path = taskPath(initial.id);
      const refusal = await http.call("POST", `${path}/transition`, 422, {
        payload: { from_version: 1, action: "complete" },
      });
      expect(refusal.body).toMatchObject({
        code: "blocked",
        details: {
          task_id: initial.id,
          blockers: [{ id: blocked.id, version: 1 }],
        },
      });
      expect(await tasks(http)).toHaveLength(2);

      const skipped = await http.write("POST", `${path}/skip`, {
        from_version: 1,
      });
      expect(skipped.version).toBe(2);
      const next = (await tasks(http)).find(
        ({ id }) => id !== blocked.id && id !== initial.id,
      );
      if (!next) throw new Error("Missing successor");
      expect(next).toMatchObject({
        version: 1,
        status: "open",
        occurrence: { date: "2026-03-08" },
      });
      const nextPath = taskPath(next.id);
      const deleted = await http.write("DELETE", `${nextPath}?from_version=1`);
      const stale = { from_version: 1, changes: {}, recurrence };
      const current = { ...stale, from_version: 2 };
      const oldEdit = await http.call("PATCH", `${nextPath}/series`, 409, {
        payload: stale,
      });
      const oldSkip = await http.call("POST", `${nextPath}/skip`, 409, {
        payload: { from_version: 1 },
      });
      for (const { body } of [oldEdit, oldSkip])
        expect(body).toMatchObject({
          _tag: "Conflict",
          latest: { id: next.id, version: 2, deleted_at: deleted.deleted_at },
        });
      await http.call("PATCH", `${nextPath}/series`, 422, { payload: current });
      await http.call("POST", `${nextPath}/skip`, 422, {
        payload: { from_version: 2 },
      });
      await http.call("POST", `${nextPath}/transition`, 404, {
        payload: { from_version: 2, action: "reopen" },
      });
      await http.write("POST", `${path}/transition`, {
        from_version: 2,
        action: "reopen",
      });
      await http.write("POST", `${path}/skip`, { from_version: 3 });
      expect(
        (await tasks(http)).filter(
          ({ occurrence }) => occurrence?.date === "2026-03-08",
        ),
      ).toEqual([
        expect.objectContaining({
          id: expect.not.stringMatching(next.id),
          version: 1,
          occurrence: expect.objectContaining({
            time: instant("2026-03-08T13:00:00Z"),
          }),
        }),
      ]);

      const token = await http.token("reader", "default", "read-only");
      const input = { task: { title: "Rule" }, recurrence };
      await http.call("POST", `${profile}/series`, 403, {
        payload: input,
        authorization: token.credential,
      });
      const absent = await http.call("POST", "/profiles/absent/series", 500, {
        payload: input,
      });
      expect(absent.body).toEqual({
        _tag: "InternalError",
        exit_code: 1,
        exit_meaning: "runtime failure",
        message: "Storage operation failed",
      });
      await http.call("POST", `${profile}/series`, 422, {
        payload: {
          ...input,
          recurrence: {
            dtstart: date("2026-03-07"),
            rrule: "FREQ=HOURLY",
            exdate: [],
          },
        },
      });
      await http.call("POST", `${profile}/series`, 400, {
        payload: { ...input, recurrence: { ...recurrence, rrule: "" } },
      });
    });
  }, 15_000);

  it("attaches and detaches a Series through an ordinary Task edit", async () => {
    await useServer(async (http) => {
      const original = await http.write("POST", `${profile}/tasks`, {
        title: "Attach me",
      });
      const path = taskPath(original.id);
      const route = path + "/recurrence";
      const dateRule = {
        dtstart: date("2026-04-01"),
        rrule: "FREQ=DAILY;COUNT=2",
        exdate: [],
      };
      const attach = {
        from_version: 1,
        changes: { title: "Attached" },
        recurrence: dateRule,
      };
      const updated = await http.write("PATCH", route, attach);
      expect(updated).toMatchObject({
        id: original.id,
        version: 2,
        title: "Attached",
        created_at: original.created_at,
        occurrence: { date: "2026-04-01", time: date("2026-04-01") },
        scheduled_at: date("2026-04-01"),
      });
      const stale = await http.call("PATCH", route, 409, {
        payload: { ...attach, recurrence: null },
      });
      expect(stale.body).toMatchObject({
        _tag: "Conflict",
        latest: { version: 2, occurrence: updated.occurrence },
      });
      const detached = await http.write("PATCH", route, {
        from_version: 2,
        changes: {},
        recurrence: null,
      });
      expect(detached).toMatchObject({
        id: original.id,
        version: 3,
        occurrence: null,
        scheduled_at: date("2026-04-01"),
      });
      const repeated = await http.write("PATCH", route, {
        from_version: 3,
        changes: {},
        recurrence: null,
      });
      expect(repeated).toMatchObject({ version: 4, occurrence: null });
      await http.call("PATCH", route, 400, {
        payload: { from_version: 4, changes: {} },
      });
      await http.call("PATCH", route, 422, {
        payload: {
          ...attach,
          from_version: 4,
          recurrence: { ...dateRule, rrule: "FREQ=HOURLY" },
        },
      });
      const complete = await http.write("POST", path + "/transition", {
        from_version: 4,
        action: "complete",
      });
      await http.call("PATCH", route, 422, {
        payload: { ...attach, from_version: 5 },
      });
      expect(await tasks(http)).toMatchObject([
        { id: original.id, version: 5, status: "done", occurrence: null },
      ]);
      const committed = (await history(http, original.id)).filter(
        ({ outcome }) => outcome === "committed",
      );
      expect(committed).toMatchObject([
        { event: { kind: "TaskCreated", series: null } },
        {
          seq: updated.operation_position?.seq,
          from_version: 1,
          to_version: 2,
          event: {
            kind: "TaskEdited",
            series_before: null,
            series_after: {
              id: updated.occurrence?.series_id,
              row_version: 1,
              recurrence: dateRule,
              created_at: updated.updated_at,
              deleted_at: null,
            },
            after: { occurrence: updated.occurrence },
          },
        },
        {
          seq: detached.operation_position?.seq,
          from_version: 2,
          to_version: 3,
          event: {
            kind: "TaskEdited",
            series_before: { row_version: 1 },
            series_after: {
              id: updated.occurrence?.series_id,
              row_version: 2,
              deleted_at: detached.updated_at,
            },
            after: { occurrence: null },
          },
        },
        {
          seq: repeated.operation_position?.seq,
          from_version: 3,
          to_version: 4,
          event: {
            kind: "TaskEdited",
            series_before: null,
            series_after: null,
          },
        },
        {
          seq: complete.operation_position?.seq,
          from_version: 4,
          to_version: 5,
          event: {
            kind: "TaskCompleted",
            next_occurrences: [],
          },
        },
      ]);
      await http.write("DELETE", path + "?from_version=5");
      await http.call("PATCH", route, 404, {
        payload: { ...attach, from_version: 5 },
      });
    });
  }, 15_000);

  it("requires the live sibling Version to reactivate a tombstoned Series", async () => {
    await useServer(async (http) => {
      const first = await http.write("POST", `${profile}/series`, {
        task: { title: "Retire one Occurrence" },
        recurrence,
      });
      const firstPath = taskPath(first.id);
      await http.write("POST", firstPath + "/transition", {
        from_version: 1,
        action: "complete",
      });
      const second = (await tasks(http)).find(({ id }) => id !== first.id);
      if (!second) throw new Error("Missing sibling");
      await http.write("POST", firstPath + "/transition", {
        from_version: 2,
        action: "reopen",
      });
      const retired = await http.write("PATCH", firstPath + "/recurrence", {
        from_version: 3,
        changes: {},
        recurrence: null,
      });

      const moved = {
        from_version: 1,
        changes: { title: "Reactivate" },
        recurrence,
      };
      const secondPath = taskPath(second.id);
      await http.call("PATCH", secondPath + "/series", 422, { payload: moved });
      await http.call("POST", secondPath + "/skip", 422, {
        payload: { from_version: 1 },
      });
      const stale = await http.call("PATCH", secondPath + "/recurrence", 409, {
        payload: { ...moved, from_version: 2 },
      });
      expect(stale.body).toMatchObject({
        _tag: "Conflict",
        latest: { id: second.id, version: 1 },
      });
      const reactivated = await http.write(
        "PATCH",
        secondPath + "/recurrence",
        moved,
      );
      expect(reactivated).toMatchObject({
        id: second.id,
        version: 2,
        title: "Reactivate",
        occurrence: second.occurrence,
      });
      const facts = (await history(http, second.id)).find(
        ({ seq }) => seq === reactivated.operation_position?.seq,
      );
      expect(facts).toMatchObject({
        from_version: 1,
        to_version: 2,
        event: {
          kind: "TaskEdited",
          series_before: {
            id: first.occurrence?.series_id,
            row_version: 2,
            deleted_at: retired.updated_at,
          },
          series_after: {
            id: first.occurrence?.series_id,
            row_version: 3,
            deleted_at: null,
          },
        },
      });
      await http.write("POST", secondPath + "/skip", { from_version: 2 });
      expect(await tasks(http)).toContainEqual(
        expect.objectContaining({
          title: "Reactivate",
          version: 1,
          occurrence: expect.objectContaining({
            series_id: first.occurrence?.series_id,
            date: "2026-03-10",
          }),
        }),
      );
    });
  }, 15_000);
});
