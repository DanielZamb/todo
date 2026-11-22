import { describe, expect, it } from "@effect/vitest";
import {
  binary,
  expectedTaskIdsAscending,
  type Frame,
  maxSeq,
  openStream,
  profileNotFound,
  query,
  readStream,
  rowsAfter,
  settle,
  snapshotFixture,
  unauthorized,
} from "./fixtures/profile-lifecycle.ts";

const at = (profile: string, id?: string) =>
  `/profiles/${profile}/tasks${id === undefined ? "" : `/${id}`}`;
const missingRead = "Profile not found; choose a Profile from GET /profiles";
const failure = (error: unknown) => [{ _tag: "Fail", error }];

describe.skipIf(!binary)(
  "packaged feeds around DELETE /profiles/{profile}",
  { timeout: 60_000 },
  () => {
    it("ends the legacy stream with candidate 15's frames, and cuts a revoked Token's stream with the audit row", async () => {
      await snapshotFixture(async ({ http, database, port, owner }) => {
        const w1 = await http.write("POST", at("work"), { title: "blocker" });
        const w2 = await http.write("POST", at("work"), { title: "dependent" });
        await http.write("POST", at("work"), { title: "third" });
        await http.write("POST", at("play"), { title: "elsewhere" });
        await http.call("POST", `${at("work", w2.id)}/dependencies`, 200, {
          payload: { from_version: w2.version, blocker_id: w1.id },
        });
        const scoped = await http.token("m65-work-rw", "work", "read-write");
        const all = await http.token("m65-all", null, "read-only");
        const cut = maxSeq(database);
        const events = "/profiles/work/events";
        const streams = {
          owner: openStream(port, events, owner, { ms: 3500 }),
          unscoped: openStream(port, events, all.credential, { ms: 3500 }),
          scoped: openStream(port, events, scoped.credential, { ms: 3500 }),
          other: openStream(port, "/profiles/play/events", owner, { ms: 2200 }),
        };
        await settle(700);
        await http.call("DELETE", "/profiles/work", 200, {
          payload: { with_tasks: true, dry_run: false },
        });
        // By kind: three Task Deletes and the tombstone. The audit rows of the cut streams
        // are written as each stream is cut, so they are read below once every stream ended.
        const rows = rowsAfter(database, cut).filter(
          ({ kind }) => kind !== "AuthAttemptRejected",
        );
        expect(rows.map(({ kind }) => kind)).toEqual([
          "TaskDeleted",
          "TaskDeleted",
          "TaskDeleted",
          "ProfileDeleted",
        ]);
        const deletedSeq = rows[3]?.seq ?? 0;
        const committedWork = query<{ seq: number; kind: string }>(
          database,
          `SELECT seq, json_extract(event, '$.kind') AS kind FROM op_log
           WHERE profile = 'work' AND outcome = 'committed' AND seq <= ? ORDER BY seq`,
          deletedSeq,
        );
        const opened = {
          owner: await streams.owner,
          unscoped: await streams.unscoped,
          scoped: await streams.scoped,
          other: await streams.other,
        };

        // The Owner and an unscoped Token see every operation, the Task Deletes in id order, the
        // tombstone, and then the Profile-level not-found; the stream ends.
        for (const reader of [opened.owner, opened.unscoped]) {
          expect(reader.status).toBe(200);
          expect(reader.ended).toBe(true);
          expect(reader.frames.map(({ event }) => event)).toEqual([
            "ready",
            ...committedWork.map(() => "operation"),
            "effect/http-api/stream/failure",
          ]);
          const operations = reader.frames.filter(
            ({ event }) => event === "operation",
          );
          expect(operations.map(({ id }) => id)).toEqual(
            committedWork.map(({ seq }) => String(seq)),
          );
          const tail = operations.slice(-4).map(({ data }) => data) as {
            event: {
              kind: string;
              before?: { id: string };
              dependencies?: { removed: unknown[] };
              access_token_ids?: string[];
            };
          }[];
          expect(tail.map(({ event }) => event.kind)).toEqual([
            "TaskDeleted",
            "TaskDeleted",
            "TaskDeleted",
            "ProfileDeleted",
          ]);
          const deletedIds = tail
            .slice(0, 3)
            .map(({ event }) => event.before?.id ?? "");
          expect(deletedIds).toEqual(expectedTaskIdsAscending(deletedIds));
          expect(
            tail.filter(({ event }) => event.dependencies?.removed?.length),
          ).toHaveLength(1);
          expect(tail[3]?.event.access_token_ids).toEqual([scoped.id]);
          expect(reader.frames.at(-1)?.data).toEqual(
            failure(profileNotFound(missingRead)),
          );
        }

        // The revoked Token's stream gets nothing of the deletion: it ends with Unauthorized "revoked".
        expect(opened.scoped.status).toBe(200);
        expect(opened.scoped.ended).toBe(true);
        const visible = opened.scoped.frames.filter(
          ({ event }) => event === "operation",
        );
        expect(visible.every(({ id }) => Number(id) <= cut)).toBe(true);
        expect(opened.scoped.frames.map(({ event }) => event)).toEqual([
          "ready",
          ...visible.map(() => "operation"),
          "effect/http-api/stream/failure",
        ]);
        expect(opened.scoped.frames.at(-1)?.data).toEqual(
          failure(unauthorized("revoked")),
        );
        // An unrelated Profile's stream is untouched: still open, no deletion frame.
        expect(opened.other.status).toBe(200);
        expect(opened.other.ended).toBe(false);
        expect(
          opened.other.frames.every(
            (frame: Frame) =>
              frame.event === "ready" ||
              (frame.data as { profile: string }).profile === "play",
          ),
        ).toBe(true);

        // Every stream the deletion cut is audited once, as candidate 15's authenticate: the
        // revoked Token as revoked, the Owner's and the unscoped Token's streams as
        // profile_deleted, each under its own credential. The unrelated Profile's stream
        // is not cut and writes nothing. The two profile_deleted rows come in either order.
        const cutRows = rowsAfter(database, deletedSeq).map(
          ({ kind, actor, profile, action, detail }) => ({
            kind,
            actor,
            profile,
            action,
            detail,
          }),
        );
        const ownerSession = query<{ id: string }>(
          database,
          "SELECT id FROM credentials WHERE kind = 'session'",
        )[0]?.id;
        expect(ownerSession).toBeDefined();
        const cutBy = (actor: string | undefined, detail: string) => ({
          kind: "AuthAttemptRejected",
          actor,
          profile: "work",
          action: "authenticate",
          detail,
        });
        expect(cutRows).toHaveLength(3);
        expect(cutRows).toEqual(
          expect.arrayContaining([
            cutBy(scoped.id, "revoked"),
            cutBy(ownerSession, "profile_deleted"),
            cutBy(all.id, "profile_deleted"),
          ]),
        );

        // Reconnecting later, from any position, is a 404 or a 401, and never a frame.
        for (const lastEventId of [0, cut, deletedSeq, deletedSeq + 5]) {
          for (const credential of [owner, all.credential]) {
            const again = await readStream(port, events, credential, {
              lastEventId,
            });
            expect(again.status).toBe(404);
            expect(again.json).toEqual(profileNotFound(missingRead));
          }
          const revoked = await readStream(port, events, scoped.credential, {
            lastEventId,
          });
          expect(revoked.status).toBe(401);
          expect(revoked.json).toEqual(unauthorized("revoked"));
        }
      });
    });

    it("audits a refused stream open once per actor and reason, as candidate 15 does", async () => {
      await snapshotFixture(async ({ http, database, port }) => {
        await http.write("POST", at("work"), { title: "one" });
        const scoped = await http.token("m65-work-rw", "work", "read-write");
        await http.call("DELETE", "/auth/tokens/m65-work-rw", 204);
        const unknown = `tok_${"0".repeat(64)}`;
        // The dedupe window is the clock minute: a pass that crosses one is run again.
        for (let pass = 0; pass < 3; pass++) {
          const cut = maxSeq(database);
          const minute = Math.floor(Date.now() / 60_000);
          for (const kind of ["events", "patches"]) {
            const revoked = await readStream(
              port,
              `/profiles/work/${kind}`,
              scoped.credential,
              { ms: 500 },
            );
            expect(revoked.status).toBe(401);
            expect(revoked.json).toEqual(unauthorized("revoked"));
            const anonymous = await readStream(
              port,
              `/profiles/work/${kind}`,
              unknown,
              { ms: 500 },
            );
            expect(anonymous.status).toBe(401);
            expect(anonymous.json).toEqual(unauthorized("invalid_credential"));
          }
          if (Math.floor(Date.now() / 60_000) !== minute) continue;
          // Four refused opens on two routes: one row per actor and reason, written at the door.
          expect(
            rowsAfter(database, cut).map(
              ({ kind, actor, profile, action, detail }) => ({
                kind,
                actor,
                profile,
                action,
                detail,
              }),
            ),
          ).toEqual([
            {
              kind: "AuthAttemptRejected",
              actor: scoped.id,
              profile: "work",
              action: "authenticate",
              detail: "revoked",
            },
            {
              kind: "AuthAttemptRejected",
              actor: "anonymous",
              profile: "work",
              action: "authenticate",
              detail: "invalid_credential",
            },
          ]);
          return;
        }
        throw new Error("Three passes crossed a minute boundary");
      });
    });

    it("keeps a refused deletion out of both feeds and out of Task History", async () => {
      await snapshotFixture(async ({ http, database, port, owner }) => {
        const w1 = await http.write("POST", at("work"), { title: "one" });
        const streams = {
          legacy: openStream(port, "/profiles/work/events", owner, {
            ms: 2500,
          }),
          patches: openStream(port, "/profiles/work/patches", owner, {
            ms: 2500,
          }),
        };
        await settle(700);
        const cut = maxSeq(database);
        // Refused (a visible Task and no "Delete Tasks too"): one rejected row, then a write.
        await http.call("DELETE", "/profiles/work", 422, {
          payload: { with_tasks: false, dry_run: false },
        });
        const w2 = await http.write("POST", at("work"), { title: "two" });
        const rows = rowsAfter(database, cut);
        expect(rows.map(({ kind, outcome }) => [kind, outcome])).toEqual([
          ["ProfileDeletionRejected", "rejected"],
          ["TaskCreated", "committed"],
        ]);
        const [rejected, created] = rows;
        const legacy = await streams.legacy;
        // The legacy stream skips the rejected sequence: no operation frame for it.
        expect(
          legacy.frames
            .filter(({ event }) => event === "operation")
            .slice(-2)
            .map(({ id }) => id),
        ).toEqual([String((rejected?.seq ?? 0) - 1), String(created?.seq)]);
        expect(
          legacy.frames.some(({ raw }) =>
            raw.includes("ProfileDeletionRejected"),
          ),
        ).toBe(false);
        // The Patch feed advances past it without a Patch: one Patch, for the write.
        const patches = await streams.patches;
        expect(patches.frames.map(({ event }) => event)).toEqual([
          "bootstrap",
          "patch",
        ]);
        expect(JSON.stringify(patches.frames[1]?.data)).toContain(w2.id);
        // Task History decodes and holds only the Task's own rows.
        const history = (
          await http.call("GET", `${at("work", w1.id)}/history`, 200)
        ).body as { event: { kind: string } }[];
        expect(history.map(({ event }) => event.kind)).toEqual(["TaskCreated"]);
      });
    });

    it("sends the Patch feed a Reset to a surviving credential and nothing to a revoked one", async () => {
      await snapshotFixture(async ({ http, port, owner }) => {
        await http.write("POST", at("work"), { title: "one" });
        await http.write("POST", at("work"), { title: "two" });
        await http.write("POST", at("play"), { title: "elsewhere" });
        const scoped = await http.token("m65-work-rw", "work", "read-write");
        const all = await http.token("m65-all", null, "read-only");
        const patches = "/profiles/work/patches";
        const streams = {
          owner: openStream(port, patches, owner, { ms: 3500 }),
          unscoped: openStream(port, patches, all.credential, { ms: 3500 }),
          scoped: openStream(port, patches, scoped.credential, { ms: 3500 }),
          other: openStream(port, "/profiles/play/patches", owner, {
            ms: 2200,
          }),
        };
        await settle(700);
        await http.call("DELETE", "/profiles/work", 200, {
          payload: { with_tasks: true, dry_run: false },
        });
        const opened = {
          owner: await streams.owner,
          unscoped: await streams.unscoped,
          scoped: await streams.scoped,
          other: await streams.other,
        };
        for (const reader of [opened.owner, opened.unscoped]) {
          expect(reader.status).toBe(200);
          expect(reader.ended).toBe(true);
          expect(reader.frames.map(({ event }) => event)).toEqual([
            "bootstrap",
            "reset",
          ]);
          expect(reader.frames[1]?.data).toEqual({
            kind: "reset",
            reason: "scope_changed",
          });
        }
        // The revoked Token receives its Bootstrap, then the stream ends with no Reset and no Patch.
        expect(opened.scoped.status).toBe(200);
        expect(opened.scoped.ended).toBe(true);
        expect(opened.scoped.frames.map(({ event }) => event)).toEqual([
          "bootstrap",
        ]);
        expect(opened.other.ended).toBe(false);
        expect(opened.other.frames.map(({ event }) => event)).toEqual([
          "bootstrap",
        ]);
        for (const credential of [owner, all.credential]) {
          const again = await readStream(port, patches, credential);
          expect(again.status).toBe(404);
          expect(again.json).toEqual(profileNotFound(missingRead));
        }
        const revoked = await readStream(port, patches, scoped.credential);
        expect(revoked.status).toBe(401);
        expect(revoked.json).toEqual(unauthorized("revoked"));
      });
    });
  },
);
