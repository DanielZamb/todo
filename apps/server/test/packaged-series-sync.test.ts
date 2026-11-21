import { createHash } from "node:crypto";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import type { Cursor, Patch } from "@todo/contract";
import { CalendarDate } from "@todo/domain";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import {
  bootstrap,
  patch,
  streamReader,
  streamRequest,
} from "./fixtures/feed-wire.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";
import { actualPatch } from "./fixtures/patch-property-client.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER;
const rule = (count: number) => ({
  dtstart: { kind: "date" as const, date: CalendarDate.make("2026-11-21") },
  rrule: `FREQ=DAILY;COUNT=${count}`,
  exdate: [],
});

it.skipIf(!binary)(
  "ships Series rules on scoped Bootstrap, live Patches and resumed Patches",
  { timeout: 25_000 },
  async () => {
    if (!binary) throw new Error("Expected packaged server");
    const home = createScratchDirectory("series-wire-");
    const database = join(home.path, "db");
    const server = launchServer(binary, home.path, { TODO_DB: database });
    const readers: ReturnType<typeof streamReader>[] = [];
    try {
      const { port, engine } = await server.ready;
      expect(engine.version).toBe("3.54.1");
      const endPoint = `http://127.0.0.1:${port}`;
      const passphrase = "isolated Series sync fixture";
      expect(
        (
          await provision(`${database}.sock`, {
            kind: "init",
            profile: "work",
            passphrase,
          })
        ).kind,
      ).toBe("initialized");
      expect(
        (
          await provision(`${database}.sock`, {
            kind: "init",
            profile: "foreign",
          })
        ).kind,
      ).toBe("initialized");
      const http = caller(port);
      const owner = await http.login(passphrase);
      const token = await http.token("series-reader", "work", "read-only");
      const published = await http.call("GET", "/openapi.json", 200);
      expect(createHash("sha256").update(published.content).digest("hex")).toBe(
        "47c9ac662d657dfc201fb610bb8ecc7bdbcafbccbb98d83141a15fbe2d354259",
      );

      async function open(credential: string, cursor?: Cursor) {
        const reader = streamReader(
          await fetch(
            streamRequest(
              `${endPoint}/profiles/work/patches`,
              credential,
              cursor ? { "last-event-id": cursor } : {},
            ),
          ),
        );
        readers.push(reader);
        return reader;
      }
      async function fresh() {
        const reader = await open(token.credential);
        try {
          return (await bootstrap(reader)).value;
        } finally {
          await reader.cancel();
        }
      }

      const live = await open(token.credential);
      const empty = (await bootstrap(live)).value;
      expect(empty.series).toEqual([]);
      const patches: Patch[] = [];
      let last = empty.cursor;
      async function accept(seq: number | undefined, series: Patch["series"]) {
        const frame = await live.frame();
        const value = actualPatch(frame);
        expect(value.through.seq).toBe(seq);
        expect(value.predecessor).toBe(last);
        expect(JSON.parse(frame.data).series).toEqual(series);
        patches.push(value);
        last = value.cursor;
        return value;
      }

      const first = await http.write("POST", "/profiles/work/series", {
        task: { title: "Two linked Occurrences" },
        recurrence: rule(3),
      });
      const id = first.occurrence?.series_id;
      if (!id) throw new Error("Expected a Series id");
      const upsert = (count: number) => ({
        upserted: [{ id, recurrence: rule(count) }],
        removed: [],
      });
      const removal = { upserted: [], removed: [id] };
      await accept(first.operation_position?.seq, upsert(3));
      const firstPath = `/profiles/work/tasks/${first.id}`;
      const done = await http.write("POST", `${firstPath}/transition`, {
        action: "complete",
        from_version: 1,
      });
      await accept(done.operation_position?.seq, undefined);
      const before = await fresh();
      expect(before.series).toEqual(upsert(3).upserted);
      expect(before.tasks).toHaveLength(2);
      const sibling = before.tasks.find((task) => task.id !== first.id);
      if (!sibling) throw new Error("Expected an unedited Occurrence");
      expect(sibling).toMatchObject({
        version: 1,
        occurrence: { series_id: id, date: "2026-11-22" },
      });

      const reopened = await http.write("POST", `${firstPath}/transition`, {
        action: "reopen",
        from_version: 2,
      });
      await accept(reopened.operation_position?.seq, undefined);
      await http.write("POST", "/profiles/foreign/series", {
        task: { title: "Foreign Series" },
        recurrence: rule(13),
      });
      await http.call("GET", "/profiles/foreign/patches", 403, {
        authorization: token.credential,
      });
      await http.call("PATCH", `${firstPath}/series`, 409, {
        payload: { from_version: 1, changes: {}, recurrence: rule(13) },
      });
      const edit = await http.write("PATCH", `${firstPath}/series`, {
        from_version: 3,
        changes: {},
        recurrence: rule(5),
      });
      const changed = await accept(edit.operation_position?.seq, upsert(5));
      expect(
        changed.tasks.upserted.map(({ id, version }) => [id, version]),
      ).toEqual([[first.id, 4]]);
      expect(changed.graph).toEqual({ upserted: [], removed: [] });
      expect(changed.catalog).toBeUndefined();
      const after = await fresh();
      expect(after.tasks.find((task) => task.id === sibling.id)).toEqual(
        sibling,
      );
      expect(after.series).toEqual(upsert(5).upserted);

      const detached = await http.write("PATCH", `${firstPath}/recurrence`, {
        from_version: 4,
        changes: {},
        recurrence: null,
      });
      await accept(detached.operation_position?.seq, removal);
      const inactive = await fresh();
      expect(inactive.series).toEqual([]);
      expect(inactive.tasks.find((task) => task.id === sibling.id)).toEqual(
        sibling,
      );

      const siblingPath = `/profiles/work/tasks/${sibling.id}`;
      const revived = await http.write("PATCH", `${siblingPath}/recurrence`, {
        from_version: 1,
        changes: {},
        recurrence: rule(5),
      });
      await accept(revived.operation_position?.seq, upsert(5));
      const active = await fresh();
      expect(active.series).toEqual(upsert(5).upserted);
      expect(
        active.tasks.find((task) => task.id === sibling.id)?.occurrence,
      ).toEqual(sibling.occurrence);

      const dropped = await http.write(
        "DELETE",
        `${siblingPath}?from_version=2`,
      );
      await accept(dropped.operation_position?.seq, removal);
      expect((await fresh()).series).toEqual([]);

      const resumed = await open(owner, empty.cursor);
      expect(await resumed.nextMessage()).toBe(":\n\n");
      for (const emitted of patches) {
        const replayed = await patch(resumed);
        expect(replayed).toEqual({
          ...emitted,
          view_clock: { ...emitted.view_clock, now: replayed.view_clock.now },
        });
      }
      await http.call("DELETE", "/auth/tokens/series-reader", 204);
      expect(await live.next()).toBeUndefined();
      await http.call("GET", "/profiles/work/patches", 401, {
        authorization: token.credential,
        headers: { "last-event-id": empty.cursor },
      });
    } finally {
      try {
        await Promise.allSettled(readers.map((reader) => reader.cancel()));
        expect((await server.stop()).stderr).toBe("");
      } finally {
        home.remove();
      }
    }
  },
);
