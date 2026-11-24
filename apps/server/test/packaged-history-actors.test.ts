// Who acted, over real HTTP on the compiled server: the route that returns each
// History entry with its actor, and the route candidate 15 has, which does not move.
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { discoverHttp, provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const tasks = "/profiles/work/tasks";
// Candidate 15's keys, in its order: what `todo history --format json` prints.
const c15Keys = [
  "seq",
  "actor",
  "profile",
  "from_version",
  "event",
  "to_version",
  "outcome",
  "reason",
];
const withoutActors = ({
  actor_kind: _kind,
  actor_label: _label,
  ...entry
}: Record<string, unknown>) => entry;

describe.skipIf(!binary)("real packaged History with actors", () => {
  it("returns each entry with its kind and a Token's name, and leaves the History route as candidate 15 has it", {
    timeout: 35000,
  }, async () => {
    const home = createScratchDirectory("p2-actors-");
    const server = launchServer(binary, home.path);
    const secret = randomBytes(24).toString("base64url");
    try {
      const ready = await server.ready;
      const socket = join(home.path, ".todo", "todo.db.sock");
      const { endpoint } = await discoverHttp(socket);
      expect(endpoint.build).toBe(ready.build);
      const http = caller(endpoint.port);
      await provision(socket, {
        kind: "init",
        profile: "work",
        passphrase: secret,
      });
      await provision(socket, { kind: "init", profile: "foreign" });
      await http.login(secret);
      const ci = await http.token("ci", null, "read-write");
      const scoped = await http.token("agent", "work", "read-only");

      const created = await http.write("POST", tasks, { title: "Who acted" });
      const path = `${tasks}/${created.id}`;
      // A Token edits it, and a Token's stale edit is refused and recorded.
      await http.call("PATCH", path, 200, {
        authorization: ci.credential,
        payload: { from_version: 1, changes: { title: "Edited by ci" } },
      });
      await http.call("PATCH", path, 409, {
        authorization: ci.credential,
        payload: { from_version: 1, changes: { title: "Stale by ci" } },
      });

      // Candidate 15's route: the same keys in the same order, none added.
      const plain = (await http.call("GET", `${path}/history`, 200)).body;
      expect(Array.isArray(plain)).toBe(true);
      const old = plain as Record<string, unknown>[];
      expect(old.map(({ event }) => (event as { kind: string }).kind)).toEqual([
        "TaskCreated",
        "TaskEdited",
        "TaskAttemptRejected",
      ]);
      for (const entry of old) expect(Object.keys(entry)).toEqual(c15Keys);

      // The route with actors: the same entries, in the same order, and nothing
      // else changed but the two fields.
      const withActors = (
        await http.call("GET", `${path}/history/with-actors`, 200)
      ).body as Record<string, unknown>[];
      expect(withActors.map(withoutActors)).toEqual(old);
      expect(
        withActors.map((entry) => [
          entry.actor_kind,
          "actor_label" in entry ? entry.actor_label : "absent",
        ]),
      ).toEqual([
        ["session", "absent"],
        ["token", "ci"],
        ["token", "ci"],
      ]);
      expect(Object.keys(withActors[0] ?? {})).toEqual([
        "seq",
        "actor",
        "actor_kind",
        "profile",
        "from_version",
        "event",
        "to_version",
        "outcome",
        "reason",
      ]);
      expect(Object.keys(withActors[1] ?? {})).toContain("actor_label");
      // A read-only Token scoped to the Profile may read it too.
      const readOnly = await http.call(
        "GET",
        `${path}/history/with-actors`,
        200,
        { authorization: scoped.credential },
      );
      expect(readOnly.body).toEqual(withActors);

      // A Task nobody wrote has no History on either route.
      const none = `${tasks}/nobody/history`;
      expect((await http.call("GET", none, 200)).body).toEqual([]);
      expect((await http.call("GET", `${none}/with-actors`, 200)).body).toEqual(
        [],
      );

      // Both routes refuse the same callers with the same bodies.
      for (const [route, status, options] of [
        [path, 401, { authorization: null }],
        [path, 401, { authorization: `ses_${"0".repeat(64)}` }],
        [
          `/profiles/foreign/tasks/${created.id}`,
          403,
          { authorization: scoped.credential },
        ],
      ] as const) {
        const refused = await http.call("GET", `${route}/history`, status, {
          ...options,
        });
        const refusedWithActors = await http.call(
          "GET",
          `${route}/history/with-actors`,
          status,
          { ...options },
        );
        expect(refusedWithActors.body).toEqual(refused.body);
      }
    } finally {
      try {
        await server.stop();
      } finally {
        home.remove();
      }
    }
  });
});
