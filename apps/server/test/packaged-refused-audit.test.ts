import { describe, expect, it } from "@effect/vitest";
import {
  binary,
  forbidden,
  type Http,
  maxSeq,
  profileNotFound,
  query,
  readStream,
  rowsAfter,
  snapshotFixture,
  unauthorized,
} from "./fixtures/profile-lifecycle.ts";

// What a refused request records, from candidate 15's own HTTP routes (compiled, 2026-11-22,
// witness.json): AuthAttemptRejected, actor the credential, Profile the path Profile when a
// Profile row has that id (a deleted one counts), else none, and the action of the route.
const at = (profile: string, id?: string) =>
  `/profiles/${profile}/tasks${id === undefined ? "" : `/${id}`}`;
const missingRead = "Profile not found; choose a Profile from GET /profiles";
const quickAdd = () => ({
  text: "hello",
  now: new Date().toISOString(),
  time_zone: "UTC",
});

let counter = 0;
/** A Token of its own: one refusal of an actor, Profile, action and detail is suppressed for a minute. */
const fresh = (
  http: Http,
  profile: string | null,
  scope: "read-only" | "read-write" = "read-write",
) => http.token(`refused-audit-${++counter}`, profile, scope);

const refusals = (database: string, after: number) =>
  rowsAfter(database, after)
    .filter(({ kind }) => kind === "AuthAttemptRejected")
    .map(({ actor, profile, action, detail }) => ({
      actor,
      profile,
      action,
      detail,
    }));
const taskRows = (database: string, after: number) =>
  query<{
    actor: string;
    profile: string | null;
    outcome: string;
    reason: string | null;
    from_version: number | null;
    kind: string;
  }>(
    database,
    `SELECT actor, profile, outcome, reason, from_version,
       json_extract(event, '$.kind') AS kind
     FROM op_log WHERE seq > ? ORDER BY seq`,
    after,
  );
/**
 * Two identical refused reads by one Token. Both builds suppress the second only inside the same
 * clock minute, so a pair that crossed a minute is made again with a Token of its own.
 */
async function repeatedRead(http: Http, database: string, path: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const reader = await fresh(http, null);
    const minute = Math.floor(Date.now() / 60_000);
    const before = maxSeq(database);
    for (let call = 0; call < 2; call++)
      await http.call("GET", path, 404, { authorization: reader.credential });
    if (Math.floor(Date.now() / 60_000) === minute)
      return { reader, rows: refusals(database, before) };
  }
  throw new Error("The clock minute changed on every attempt");
}
const sessionId = (database: string) =>
  query<{ id: string }>(
    database,
    "SELECT id FROM credentials WHERE kind = 'session'",
  )[0]?.id ?? "";

describe.skipIf(!binary)(
  "packaged refused-request audit rows, as candidate 15's HTTP routes record them",
  { timeout: 90_000 },
  () => {
    it("records a refused read of a hidden Profile with the route's own action", async () => {
      await snapshotFixture(async ({ http, database }) => {
        const task = await http.write("POST", at("work"), { title: "hidden" });
        const routes = [
          ["GET", at("work", task.id), "read", undefined],
          ["GET", at("work"), "read", undefined],
          ["GET", `${at("work", task.id)}/history`, "read", undefined],
          ["GET", "/profiles/work/catalog", "read", undefined],
          [
            "POST",
            "/profiles/work/quick-add/parse",
            "authenticate",
            quickAdd(),
          ],
        ] as const;
        for (const [method, path, action, payload] of routes) {
          const outsider = await fresh(http, "play");
          const before = maxSeq(database);
          const refused = await http.call(method, path, 403, {
            authorization: outsider.credential,
            ...(payload === undefined ? {} : { payload }),
          });
          expect(refused.body).toEqual(forbidden("profile_scope"));
          expect(refusals(database, before)).toEqual([
            {
              actor: outsider.id,
              profile: "work",
              action,
              detail: "profile_scope",
            },
          ]);
        }
      });
    });

    it("records a refused move or copy as `authenticate`, under the Profile each check named", async () => {
      await snapshotFixture(async ({ http, database }) => {
        const w1 = await http.write("POST", at("work"), { title: "work one" });
        const p1 = await http.write("POST", at("play"), { title: "play one" });
        const owner = sessionId(database);
        const inWork = {
          from_version: w1.version,
          destination_profile: "play",
        };
        const cases = [
          // [what, path source, task, payload, Token scope or "unscoped", status, body, rows]
          [
            "destination hidden",
            "work",
            w1.id,
            inWork,
            { profile: "work", scope: "read-write" },
            403,
            forbidden("profile_scope"),
            { profile: "play", detail: "profile_scope" },
          ],
          [
            "source hidden",
            "play",
            p1.id,
            { from_version: p1.version, destination_profile: "work" },
            { profile: "work", scope: "read-write" },
            403,
            forbidden("profile_scope"),
            { profile: "play", detail: "profile_scope" },
          ],
          [
            "read-only Token, source reachable, destination hidden",
            "work",
            w1.id,
            inWork,
            { profile: "work", scope: "read-only" },
            403,
            forbidden("write_scope"),
            // The source is checked first: one row under it, none for the destination.
            { profile: "work", detail: "write_scope" },
          ],
          [
            "scoped Token, absent destination",
            "work",
            w1.id,
            { ...inWork, destination_profile: "nowhere" },
            { profile: "work", scope: "read-write" },
            403,
            forbidden("profile_scope"),
            { profile: null, detail: "profile_scope" },
          ],
        ] as const;
        for (const verb of ["move", "copy"]) {
          for (const [
            name,
            from,
            task,
            payload,
            token,
            status,
            body,
            row,
          ] of cases) {
            const actor = await fresh(http, token.profile, token.scope);
            const before = maxSeq(database);
            const refused = await http.call(
              "POST",
              `${at(from, task)}/${verb}`,
              status,
              { payload, authorization: actor.credential },
            );
            expect(refused.body, `${verb}, ${name}`).toEqual(body);
            expect(refusals(database, before), `${verb}, ${name}`).toEqual([
              { actor: actor.id, action: "authenticate", ...row },
            ]);
          }
        }

        // A credential that is not refused at the door, and an absent destination: one rejected
        // Task row under the SOURCE Profile and no authorization row (c15: Store.move and
        // rejectClientWrite). Candidate 15's HTTP does this too, so it is parity.
        const unscoped = await fresh(http, null);
        const validation = {
          _tag: "InvalidTask",
          exit_code: 2,
          exit_meaning: "validation or usage",
          message: "validation",
        };
        for (const [who, actor, authorization] of [
          ["unscoped Token", unscoped.id, unscoped.credential],
          ["Owner Session", owner, undefined],
        ] as const) {
          for (const verb of ["move", "copy"]) {
            const before = maxSeq(database);
            const refused = await http.call(
              "POST",
              `${at("work", w1.id)}/${verb}`,
              422,
              {
                payload: { ...inWork, destination_profile: "nowhere" },
                ...(authorization === undefined ? {} : { authorization }),
              },
            );
            expect(refused.body, `${who} ${verb}`).toEqual(validation);
            expect(taskRows(database, before), `${who} ${verb}`).toEqual([
              {
                actor,
                profile: "work",
                outcome: "rejected",
                reason: "validation",
                from_version: w1.version,
                kind: "TaskAttemptRejected",
              },
            ]);
          }
        }
      });
    });

    it("records a refused Revert as candidate 15 does: `read` at the door, then `mutate`, or `authenticate` for a moved pair", async () => {
      await snapshotFixture(async ({ http, database }) => {
        // c15 revertTask: readState (`read`, commands.ts:1927), then a moved pair authenticates its
        // departure and arrival (`authenticate`, :1989-1998); any other Revert writes as `mutate`.
        const edited = await http.write("POST", at("work"), { title: "edit" });
        await http.write("PATCH", at("work", edited.id), {
          from_version: edited.version,
          changes: { title: "edited" },
        });
        const edit = {
          from_version: edited.version + 1,
          seq: maxSeq(database),
        };
        const moving = await http.write("POST", at("work"), { title: "move" });
        const moved = await http.write(
          "POST",
          `${at("work", moving.id)}/move`,
          {
            from_version: moving.version,
            destination_profile: "play",
          },
        );
        const arrival = { from_version: moved.version, seq: maxSeq(database) };
        const cases = [
          // [what, path Profile, task, payload, Token, body, row]
          [
            "Token of another Profile",
            "work",
            edited.id,
            edit,
            { profile: "play", scope: "read-write" },
            forbidden("profile_scope"),
            { action: "read", profile: "work", detail: "profile_scope" },
          ],
          [
            "read-only Token",
            "work",
            edited.id,
            edit,
            { profile: "work", scope: "read-only" },
            forbidden("write_scope"),
            { action: "mutate", profile: "work", detail: "write_scope" },
          ],
          [
            "moved pair, read-only unscoped Token",
            "play",
            moving.id,
            arrival,
            { profile: null, scope: "read-only" },
            forbidden("write_scope"),
            { action: "authenticate", profile: "work", detail: "write_scope" },
          ],
          [
            "moved pair, Token of the arrival Profile",
            "play",
            moving.id,
            arrival,
            { profile: "play", scope: "read-write" },
            forbidden("profile_scope"),
            {
              action: "authenticate",
              profile: "work",
              detail: "profile_scope",
            },
          ],
        ] as const;
        for (const [name, from, task, payload, token, body, row] of cases) {
          const actor = await fresh(http, token.profile, token.scope);
          const before = maxSeq(database);
          const refused = await http.call(
            "POST",
            `${at(from, task)}/revert`,
            403,
            { payload, authorization: actor.credential },
          );
          expect(refused.body, name).toEqual(body);
          expect(refusals(database, before), name).toEqual([
            { actor: actor.id, ...row },
          ]);
        }

        // Two refusals of one Token inside one minute leave ONE row when the second records the
        // same action, detail and Profile as the first, because the second is suppressed as a
        // repeat. A clock minute that turns between them is retried with a Token of its own.
        const once = async (
          name: string,
          token: { profile: string; scope: "read-write" | "read-only" },
          first: (credential: string) => Promise<unknown>,
          second: (credential: string) => Promise<unknown>,
          row: { action: string; profile: string; detail: string },
        ) => {
          for (let attempt = 0; ; attempt++) {
            const actor = await fresh(http, token.profile, token.scope);
            const minute = Math.floor(Date.now() / 60_000);
            const before = maxSeq(database);
            await first(actor.credential);
            await second(actor.credential);
            if (Math.floor(Date.now() / 60_000) !== minute) {
              if (attempt < 2) continue;
              throw new Error("The clock minute changed on every attempt");
            }
            expect(refusals(database, before), name).toEqual([
              { actor: actor.id, ...row },
            ]);
            return;
          }
        };
        // The regression this pins (http-m63-transfer, revert-move-denied): a Token of the arrival
        // Profile, refused a copy out of the departure Profile, then refused the moved pair's
        // Revert at the arrival: c15 reads the arrival, then authenticates the departure, the same
        // `authenticate` refusal as the copy, so it writes nothing more.
        const copyable = await http.write("POST", at("work"), {
          title: "copy",
        });
        await once(
          "moved pair after a refused copy",
          { profile: "play", scope: "read-write" },
          (credential) =>
            http.call("POST", `${at("work", copyable.id)}/copy`, 403, {
              payload: {
                from_version: copyable.version,
                destination_profile: "play",
              },
              authorization: credential,
            }),
          (credential) =>
            http.call("POST", `${at("play", moving.id)}/revert`, 403, {
              payload: arrival,
              authorization: credential,
            }),
          { action: "authenticate", profile: "work", detail: "profile_scope" },
        );
        // And the door: a refused read, then a refused Revert of the same Profile.
        await once(
          "read, then Revert",
          { profile: "play", scope: "read-write" },
          (credential) =>
            http.call("GET", at("work", edited.id), 403, {
              authorization: credential,
            }),
          (credential) =>
            http.call("POST", `${at("work", edited.id)}/revert`, 403, {
              payload: edit,
              authorization: credential,
            }),
          { action: "read", profile: "work", detail: "profile_scope" },
        );
      });
    });

    it("records a read or a stream open on an already deleted Profile, once a minute per actor and route", async () => {
      await snapshotFixture(
        async ({ http, database, port, owner: ownerCredential }) => {
          const gone = await http.write("POST", at("play"), { title: "gone" });
          const scoped = await fresh(http, "play");
          await http.call("DELETE", "/profiles/play", 200, {
            payload: { with_tasks: true, dry_run: false },
          });
          const owner = sessionId(database);
          const deleted = (action: string, actor: string) => [
            { actor, profile: "play", action, detail: "profile_deleted" },
          ];
          const reads = [
            ["GET", at("play"), "read", undefined],
            ["GET", at("play", gone.id), "read", undefined],
            ["GET", `${at("play", gone.id)}/history`, "read", undefined],
            ["GET", "/profiles/play/catalog", "read", undefined],
            [
              "POST",
              "/profiles/play/quick-add/parse",
              "authenticate",
              quickAdd(),
            ],
          ] as const;
          for (const [method, path, action, payload] of reads) {
            const reader = await fresh(http, null);
            const before = maxSeq(database);
            const refused = await http.call(method, path, 404, {
              authorization: reader.credential,
              ...(payload === undefined ? {} : { payload }),
            });
            expect(refused.body, path).toEqual(profileNotFound(missingRead));
            expect(refusals(database, before), path).toEqual(
              deleted(action, reader.id),
            );
          }
          const opens = [
            ["legacy, no cursor", "/profiles/play/events", undefined],
            ["legacy, cursor 0", "/profiles/play/events", 0],
            [
              "legacy, cursor past the deletion",
              "/profiles/play/events",
              maxSeq(database) + 1000,
            ],
            ["Patch feed", "/profiles/play/patches", undefined],
          ] as const;
          for (const [name, path, lastEventId] of opens) {
            const reader = await fresh(http, null);
            const before = maxSeq(database);
            const open = await readStream(port, path, reader.credential, {
              ...(lastEventId === undefined ? {} : { lastEventId }),
            });
            expect(open.status, name).toBe(404);
            expect(open.json, name).toEqual(profileNotFound(missingRead));
            expect(refusals(database, before), name).toEqual(
              deleted("authenticate", reader.id),
            );
          }

          // The Owner Session is refused the same way, under its own actor.
          let before = maxSeq(database);
          await http.call("GET", at("play"), 404);
          expect(refusals(database, before)).toEqual(deleted("read", owner));
          before = maxSeq(database);
          const ownerOpen = await readStream(
            port,
            "/profiles/play/events",
            ownerCredential,
          );
          expect(ownerOpen.status).toBe(404);
          expect(refusals(database, before)).toEqual(
            deleted("authenticate", owner),
          );

          // The same actor, Profile, action and detail inside one clock minute write one row.
          const repeated = await repeatedRead(http, database, at("play"));
          expect(repeated.rows).toEqual(deleted("read", repeated.reader.id));

          // The credential the deletion revoked is refused as revoked, as before.
          before = maxSeq(database);
          expect(
            (
              await http.call("GET", at("play"), 401, {
                authorization: scoped.credential,
              })
            ).body,
          ).toEqual(unauthorized("revoked"));
          expect(refusals(database, before)).toEqual([
            {
              actor: scoped.id,
              profile: "play",
              action: "read",
              detail: "revoked",
            },
          ]);

          // A Profile that never existed, asked by the Owner Session, is an empty list (candidate
          // 15's absent read) and writes nothing.
          before = maxSeq(database);
          expect(
            (await http.call("GET", "/profiles/nowhere/tasks", 200)).body,
          ).toEqual([]);
          expect(refusals(database, before)).toEqual([]);
        },
      );
    });
  },
);
