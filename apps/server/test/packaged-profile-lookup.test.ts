import { describe, expect, it } from "@effect/vitest";
import {
  badRequest,
  binary,
  expectedTaskIdsAscending,
  provision,
  query,
  rowsAfter,
  snapshotFixture,
  unauthorized,
} from "./fixtures/profile-lifecycle.ts";

const at = (profile: string, id?: string) =>
  `/profiles/${profile}/tasks${id === undefined ? "" : `/${id}`}`;
const find = (prefix: string) => `/tasks/lookup?prefix=${prefix}`;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

type Match = {
  profile: { id: string; name: string };
  task_id: string;
  title: string;
  project: string | null;
};
type Made = {
  id: string;
  profile: string;
  title: string;
  project: string | null;
};

describe.skipIf(!binary)(
  "packaged GET /tasks/lookup",
  { timeout: 60_000 },
  () => {
    it("finds Tasks by id prefix across the Profiles a credential may read, in candidate 15's order", async () => {
      await snapshotFixture(async ({ http, database }) => {
        // Raw code-unit order puts Zeta, play, work, Éclair; a locale order would not.
        const socket = `${database}.sock`;
        for (const profile of ["Zeta", "Éclair"])
          await provision(socket, { kind: "init", profile });
        const names = ["work", "play", "Zeta", "Éclair"];
        const made: Made[] = [];
        // Create until two Profiles share a first hex digit and one Profile has
        // two Tasks that do (the order inside a Profile is by Task id).
        let shared = "";
        let within = "";
        for (let index = 0; index < 160 && (!shared || !within); index++) {
          const profile = names[index % names.length] ?? "work";
          const project = index % 2 === 0 ? "Errands" : null;
          const task = await http.write("POST", at(profile), {
            title: `lookup ${index}`,
            ...(project === null ? {} : { project_name: project }),
          });
          made.push({
            id: task.id,
            profile,
            title: `lookup ${index}`,
            project,
          });
          const digit = task.id.slice(0, 1);
          const holders = new Set(
            made.filter(({ id }) => id.startsWith(digit)).map((m) => m.profile),
          );
          if (!shared && holders.size >= 3) shared = digit;
          const mine = made.filter(
            (m) => m.profile === profile && m.id.startsWith(digit),
          );
          if (!within && mine.length >= 2) within = digit;
        }
        expect(shared).not.toBe("");
        expect(within).not.toBe("");

        const expected = (
          prefix: string,
          visible: (profile: string) => boolean,
          list: readonly Made[] = made,
        ): Match[] =>
          list
            .filter(
              (m) =>
                visible(m.profile) && m.id.startsWith(prefix.toLowerCase()),
            )
            .sort((a, b) => cmp(a.profile, b.profile) || cmp(a.id, b.id))
            .map((m) => ({
              profile: { id: m.profile, name: m.profile },
              task_id: m.id,
              title: m.title,
              project: m.project,
            }));
        const everyone = () => true;

        // The Owner sees every live Profile; matches come by Profile name, id, then Task id.
        const owner = await http.call("GET", find(shared), 200);
        expect(owner.body).toEqual(expected(shared, everyone));
        const profilesSeen = [
          ...new Set((owner.body as Match[]).map((m) => m.profile.name)),
        ];
        expect(profilesSeen).toEqual([...profilesSeen].sort(cmp));
        expect(profilesSeen.length).toBeGreaterThanOrEqual(3);
        const sameProfile = await http.call("GET", find(within), 200);
        expect(sameProfile.body).toEqual(expected(within, everyone));
        // Upper case matches the same Tasks; one Task by its whole id.
        expect(
          (await http.call("GET", find(shared.toUpperCase()), 200)).body,
        ).toEqual(expected(shared, everyone));
        // Letters need a Task id with a hex letter among its first eight digits.
        const lettered = made.find(({ id }) => /[a-f]/u.test(id.slice(0, 8)));
        if (!lettered) throw new Error("No Task id with a hex letter");
        const letters = lettered.id.slice(0, 8);
        expect(letters.toUpperCase()).not.toBe(letters);
        const byLetters = expected(letters, everyone);
        expect(byLetters.length).toBeGreaterThan(0);
        expect(
          (await http.call("GET", find(letters.toUpperCase()), 200)).body,
        ).toEqual(byLetters);
        expect((await http.call("GET", find(letters), 200)).body).toEqual(
          byLetters,
        );
        const one = made[0];
        if (!one) throw new Error("No Task made");
        expect((await http.call("GET", find(one.id), 200)).body).toEqual([
          {
            profile: { id: one.profile, name: one.profile },
            task_id: one.id,
            title: one.title,
            project: one.project,
          },
        ]);
        // 8 hex digits and the hyphen, the longest prefix a UUID allows (36), and a lone hyphen.
        expect(
          (await http.call("GET", find(one.id.slice(0, 9)), 200)).body,
        ).toEqual(expected(one.id.slice(0, 9), everyone));
        expect((await http.call("GET", find(one.id), 200)).body).toHaveLength(
          1,
        );
        expect((await http.call("GET", find("-"), 200)).body).toEqual([]);
        expect(
          (await http.call("GET", find("-".repeat(36)), 200)).body,
        ).toEqual([]);
        expect(
          (await http.call("GET", find("f".repeat(36)), 200)).body,
        ).toEqual([]);

        // Authority: every live credential may look up; a scoped one only in its own Profile.
        const scopedWork = await http.token(
          "m65-work-rw",
          "work",
          "read-write",
        );
        const scopedPlay = await http.token("m65-play-ro", "play", "read-only");
        const scopedZeta = await http.token(
          "m65-zeta-rw",
          "Zeta",
          "read-write",
        );
        const unscopedRw = await http.token("m65-all-rw", null, "read-write");
        const unscopedRo = await http.token("m65-all-ro", null, "read-only");
        for (const token of [unscopedRw, unscopedRo])
          expect(
            (
              await http.call("GET", find(shared), 200, {
                authorization: token.credential,
              })
            ).body,
          ).toEqual(expected(shared, everyone));
        for (const [token, profile] of [
          [scopedWork, "work"],
          [scopedPlay, "play"],
          [scopedZeta, "Zeta"],
        ] as const)
          expect(
            (
              await http.call("GET", find(shared), 200, {
                authorization: token.credential,
              })
            ).body,
          ).toEqual(expected(shared, (p) => p === profile));
        // A prefix nothing in the scoped Profile starts with is an empty 200, not a refusal.
        const elsewhere = made.find((m) => m.profile === "play");
        if (!elsewhere) throw new Error("No play Task");
        const onlyPlay = elsewhere.id.slice(0, 36);
        expect(
          (
            await http.call("GET", find(onlyPlay), 200, {
              authorization: scopedWork.credential,
            })
          ).body,
        ).toEqual([]);

        // Refusals: decoding runs before authorization, then the credential.
        const cut = (
          query<{ seq: number }>(
            database,
            "SELECT max(seq) AS seq FROM op_log",
          )[0] ?? {
            seq: 0,
          }
        ).seq;
        for (const prefix of [
          "",
          "zz",
          "ab%20cd",
          "a".repeat(37),
          "abcdefg",
          "%",
          "ab.cd",
        ])
          expect(
            (
              await http.call("GET", find(prefix), 400, {
                authorization: null,
              })
            ).body,
          ).toEqual(badRequest("query"));
        for (const path of [
          "/tasks/lookup",
          `/tasks/lookup?prefix=${shared}&prefix=${shared}`,
        ])
          expect((await http.call("GET", path, 400)).body).toEqual(
            badRequest("query"),
          );
        expect(
          (await http.call("GET", `${find(shared)}&limit=1`, 400)).body,
        ).toEqual({
          exit_code: 2,
          exit_meaning: "validation or usage",
          generated_at: expect.any(String),
          code: "invalid_query",
          message: "Unknown query parameter: limit",
        });
        for (const method of ["POST", "PUT", "PATCH", "DELETE"])
          expect(
            (
              await http.call(method, find(shared), 400, {
                ...(method === "DELETE" ? {} : { payload: {} }),
              })
            ).body,
          ).toEqual({
            exit_code: 2,
            exit_meaning: "validation or usage",
            generated_at: expect.any(String),
            code: "invalid_query",
            message: "Unknown query parameter: prefix",
          });
        for (const authorization of [
          null,
          "not-a-credential",
          `tok_${"0".repeat(64)}`,
          `ses_${"0".repeat(64)}`,
        ])
          expect(
            (await http.call("GET", find(shared), 401, { authorization })).body,
          ).toEqual(unauthorized("invalid_credential"));
        await http.call("DELETE", "/auth/tokens/m65-play-ro", 204);
        expect(
          (
            await http.call("GET", find(shared), 401, {
              authorization: scopedPlay.credential,
            })
          ).body,
        ).toEqual(unauthorized("revoked"));
        // Four anonymous refusals share one row, the revoked Token has its own; no success wrote one.
        const audit = rowsAfter(database, cut).filter(
          (row) => row.kind === "AuthAttemptRejected",
        );
        expect(
          audit.map(({ actor, profile, action, detail }) => ({
            actor,
            profile,
            action,
            detail,
          })),
        ).toEqual([
          {
            actor: "anonymous",
            profile: null,
            action: "read",
            detail: "invalid_credential",
          },
          {
            actor: scopedPlay.id,
            profile: null,
            action: "read",
            detail: "revoked",
          },
        ]);

        // Deleted Tasks do not match, done Tasks do, and a deleted Profile's Tasks vanish.
        const doomed = made.find((m) => m.profile === "work");
        const finished = made.find((m) => m.profile === "Zeta");
        if (!doomed || !finished) throw new Error("Expected Tasks");
        const versionOf = async (profile: string, id: string) =>
          (
            (await http.call("GET", at(profile, id), 200)).body as {
              version: number;
            }
          ).version;
        await http.call(
          "DELETE",
          `${at("work", doomed.id)}?from_version=${await versionOf("work", doomed.id)}`,
          200,
        );
        await http.call("POST", `${at("Zeta", finished.id)}/transition`, 200, {
          payload: {
            from_version: await versionOf("Zeta", finished.id),
            action: "complete",
          },
        });
        const live = made.filter(({ id }) => id !== doomed.id);
        expect((await http.call("GET", find(doomed.id), 200)).body).toEqual([]);
        expect((await http.call("GET", find(finished.id), 200)).body).toEqual(
          expected(finished.id, everyone, live),
        );
        expect(
          (await http.call("GET", find(finished.id), 200)).body,
        ).toHaveLength(1);
        await http.call("DELETE", "/profiles/Zeta", 200, {
          payload: { with_tasks: true, dry_run: false },
        });
        expect((await http.call("GET", find(finished.id), 200)).body).toEqual(
          [],
        );
        expect(
          (
            await http.call("GET", find(shared), 200, {
              authorization: unscopedRo.credential,
            })
          ).body,
        ).toEqual(expected(shared, (profile) => profile !== "Zeta", live));
        // Ordering of Task ids inside the Profile is plain ascending order.
        const ids = (sameProfile.body as Match[])
          .filter(
            (m) =>
              m.profile.name ===
              (expected(within, everyone)[0]?.profile.name ?? ""),
          )
          .map((m) => m.task_id);
        expect(ids).toEqual(expectedTaskIdsAscending(ids));
      });
    });
  },
);
