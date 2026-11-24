import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { CatalogReply, PlanningView, Projects, Tags } from "@todo/contract";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const strict = { onExcessProperty: "error" } as const;
const decodeCatalog = Schema.decodeUnknownSync(CatalogReply, strict);
const decodeView = Schema.decodeUnknownSync(PlanningView, strict);
const decodeProjects = Schema.decodeUnknownSync(Projects, strict);
const decodeTags = Schema.decodeUnknownSync(Tags, strict);
// Every Task here is due after the real clock, so the server's reminder job
// never appends a ReminderFired between two reads of a position. The year has
// no other meaning: every Planning day below is measured against this clock.
const clock = "now=2099-06-01T12%3A00%3A00Z&time_zone=UTC";
const base = "/profiles/work";
const catalog = `${base}/catalog?${clock}`;
const tasks = `${base}/tasks`;
const date = (value: string) => ({ kind: "date", date: value });
const instant = (utc: string, time_zone: string) => ({
  kind: "instant",
  utc,
  time_zone,
});
const idsOf = (body: typeof PlanningView.Type) =>
  body.groups.map(({ name, tasks }) => [name, tasks.map(({ id }) => id)]);
const known = (body: typeof CatalogReply.Type) =>
  String(
    new URLSearchParams({
      known_generation: body.position.generation,
      known_seq: String(body.position.seq),
      known_day: body.day,
      known_stamp: body.stamp,
    }),
  );

function changed(body: unknown) {
  const decoded = decodeCatalog(body);
  if (decoded.unchanged) throw new Error("Expected a changed Catalog");
  return decoded;
}

type Http = ReturnType<typeof caller>;
async function stock(run: (http: Http, socket: string) => Promise<void>) {
  const scratch = createScratchDirectory("m51-");
  const active = launchServer(binary, scratch.path);
  try {
    const { port, engine } = await active.ready;
    expect(engine.version).toBe("3.54.1");
    const socket = join(scratch.path, ".todo", "todo.db.sock");
    const passphrase = randomBytes(24).toString("base64url");
    expect(
      (await provision(socket, { kind: "init", profile: "work", passphrase }))
        .kind,
    ).toBe("initialized");
    expect(
      (await provision(socket, { kind: "init", profile: "other" })).kind,
    ).toBe("initialized");
    const http = caller(port);
    await http.login(passphrase);
    await run(http, socket);
  } finally {
    await active.stop();
    scratch.remove();
  }
}

describe.skipIf(!binary)("packaged Catalog and planning reads", () => {
  it(
    "charges the search budget across Tasks and keeps blank matches",
    { timeout: 20000 },
    () =>
      stock(async (http) => {
        const description = "b".repeat(30_000);
        for (let i = 0; i < 174; i++) {
          await http.write("POST", tasks, {
            title: `Large Task ${i}`,
            description,
            project_name: i === 0 ? "Small" : "Large",
          });
        }
        const result = await http.call(
          "GET",
          `${catalog}&text=large&tasks=matching`,
          422,
        );
        expect(result.body).toEqual({
          code: "search_too_broad",
          message:
            "Search is too broad. Narrow the search with a Project, Tag or Status filter, use fewer or shorter words, or quote a phrase.",
          exit_code: 2,
          exit_meaning: "validation or usage",
          generated_at: expect.any(String),
        });
        const small = changed(
          (
            await http.call(
              "GET",
              `${catalog}&project=Small&text=large&tasks=matching`,
              200,
            )
          ).body,
        );
        expect(small.counts.all).toBe(174);
        expect(
          small.tasks.map((task) => [task.title, task.search_matches]),
        ).toEqual([["Large Task 0", [{ field: "title", start: 0, end: 5 }]]]);
        const blank = changed(
          (
            await http.call(
              "GET",
              `${catalog}&project=Small&text=%20&tasks=matching`,
              200,
            )
          ).body,
        );
        expect(
          blank.tasks.map((task) => [task.title, task.search_matches]),
        ).toEqual([["Large Task 0", []]]);
      }),
  );

  it(
    "keeps overlap, distinct counts, scoped definitions and all vs matching",
    { timeout: 15000 },
    () =>
      stock(async (http) => {
        const read = (await http.token("scoped", "work", "read-only"))
          .credential;
        const write = (await http.token("scoped-writer", "work", "read-write"))
          .credential;
        await http.write("POST", "/profiles/other/tasks", {
          title: "Hidden",
          project_name: "Invisible",
          tag_names: ["invisible"],
        });
        const overlap = await http.write("POST", tasks, {
          title: "Follow up",
          due_at: date("2099-05-31"),
          scheduled_at: date("2099-06-01"),
          project_name: "Queue 2",
          tag_names: ["zeta", "alpha"],
        });
        const zone = await http.write("POST", tasks, {
          title: "Stored zone",
          priority: "P1",
          due_at: instant("2099-06-02T02:00:00Z", "America/Bogota"),
        });
        const closed = await http.write("POST", tasks, {
          title: "Close",
          project_name: "Queue 10",
          tag_names: ["empty"],
          due_at: date("2099-06-01"),
        });
        await http.write("POST", `${tasks}/${closed.id}/transition`, {
          action: "complete",
          from_version: closed.version,
        });
        const hidden = await http.write("POST", tasks, {
          title: "Deleted",
          due_at: date("2099-05-30"),
        });
        await http.write("DELETE", `${tasks}/${hidden.id}?from_version=1`);
        const get = (path: string, status = 200) =>
          http.call("GET", path, status, { authorization: read });

        const projects = decodeProjects((await get(`${base}/projects`)).body);
        const tags = decodeTags((await get(`${base}/tags`)).body);
        expect(
          projects.map(({ name, open_task_count }) => [name, open_task_count]),
        ).toEqual([
          ["Queue 2", 1],
          ["Queue 10", 0],
        ]);
        expect(
          tags.map(({ name, open_task_count }) => [name, open_task_count]),
        ).toEqual([
          ["alpha", 1],
          ["empty", 0],
          ["zeta", 1],
        ]);
        expect(projects.map(({ id }) => id)).toEqual([
          overlap.project_id,
          closed.project_id,
        ]);
        expect(tags.map(({ id }) => id)).toEqual([
          overlap.tags[0],
          closed.tags[0],
          overlap.tags[1],
        ]);
        expect(
          (
            await http.call("GET", `${base}/projects`, 200, {
              authorization: write,
            })
          ).body,
        ).toEqual(projects);

        const planning = decodeView(
          (await get(`${base}/views/today?${clock}`)).body,
        );
        expect(idsOf(planning)).toEqual([
          ["Overdue", [overlap.id]],
          ["Due today", [zone.id]],
          ["Scheduled today", [overlap.id]],
        ]);
        expect(planning.now).toBe("2099-06-01T12:00:00Z");
        expect(planning.groups[0]?.tasks[0]?.version).toBe(1);

        const matchingPath = `${catalog}&view=today&tasks=matching&text=foll&project_id=${overlap.project_id}&tag_id=${overlap.tags[0]}`;
        const matching = changed((await get(matchingPath)).body);
        expect(matching.profiles.map(({ id }) => id)).toEqual(["work"]);
        expect(matching.projects).toEqual(projects);
        expect(matching.tags).toEqual(tags);
        expect(matching.counts).toEqual({
          all: 2,
          today: 2,
          overdue: 1,
          scheduled: 1,
          inbox: 0,
        });
        expect(matching.view.groups).toEqual([
          { name: "Overdue", task_ids: [overlap.id] },
          { name: "Due today", task_ids: [] },
          { name: "Scheduled today", task_ids: [] },
        ]);
        expect(
          matching.tasks.map(({ id, version, search_matches, depends_on }) => ({
            id,
            version,
            search_matches,
            depends_on,
          })),
        ).toEqual([
          {
            id: overlap.id,
            version: 1,
            search_matches: [{ field: "title", start: 0, end: 6 }],
            depends_on: undefined,
          },
        ]);
        const all = changed(
          (await get(`${catalog}&view=today&text=foll`)).body,
        );
        expect(all.tasks.map(({ id }) => id)).toEqual([
          zone.id,
          overlap.id,
          closed.id,
        ]);
        expect(
          all.tasks.map((task) => Object.hasOwn(task, "search_matches")),
        ).toEqual([false, true, false]);
        expect(
          decodeCatalog((await get(`${matchingPath}&${known(matching)}`)).body),
        ).toEqual({
          unchanged: true,
          position: matching.position,
          day: matching.day,
          stamp: matching.stamp,
        });
        for (const [name, expected] of [
          ["overdue", [["Overdue", [overlap.id]]]],
          ["scheduled", [["Scheduled", [overlap.id]]]],
          ["inbox", [["Inbox", []]]],
        ] as const) {
          expect(
            idsOf(
              decodeView((await get(`${base}/views/${name}?${clock}`)).body),
            ),
          ).toEqual(expected);
          expect(
            changed(
              (await get(`${catalog}&view=${name}&tasks=matching`)).body,
            ).view.groups.map(({ name, task_ids }) => [name, task_ids]),
          ).toEqual(expected);
        }
        for (const name of ["projects", "tags", "catalog", "views/today"]) {
          expect((await get(`/profiles/other/${name}`, 403)).body).toEqual({
            _tag: "Forbidden",
            message: "profile_scope",
            exit_code: 3,
            exit_meaning: "not found or auth missing",
          });
        }
      }),
  );

  it(
    "uses the public position for refusals, global commits and same-position Profile discovery",
    { timeout: 15000 },
    () =>
      stock(async (http, socket) => {
        const scope = (await http.token("scope", "work", "read-only"))
          .credential;
        const task = await http.write("POST", tasks, { title: "Versioned" });
        const start = changed((await http.call("GET", catalog, 200)).body);
        const scoped = changed(
          (await http.call("GET", catalog, 200, { authorization: scope })).body,
        );
        expect(start.tasks.map(({ id }) => id)).toEqual([task.id]);
        await http.call("PATCH", `${tasks}/${task.id}`, 409, {
          payload: { from_version: 2, changes: { title: "Refused" } },
        });
        const rejected = decodeCatalog(
          (await http.call("GET", `${catalog}&${known(start)}`, 200)).body,
        );
        expect(rejected).toEqual({
          unchanged: true,
          day: start.day,
          stamp: start.stamp,
          position: { generation: "initial", seq: start.position.seq + 1 },
        });
        const foreign = await http.write("POST", "/profiles/other/tasks", {
          title: "Foreign",
        });
        const load = changed(
          (await http.call("GET", `${catalog}&${known(rejected)}`, 200)).body,
        );
        expect(load.position).toEqual(foreign.operation_position);
        expect(load.tasks.map(({ id }) => id)).toEqual([task.id]);
        expect(load.position.seq).toBe(start.position.seq + 2);
        expect(load.stamp).toBe(start.stamp);
        expect(
          (await provision(socket, { kind: "init", profile: "new" })).kind,
        ).toBe("initialized");
        const newlyVisible = changed(
          (await http.call("GET", `${catalog}&${known(load)}`, 200)).body,
        );
        expect(newlyVisible.position).toEqual(load.position);
        expect(newlyVisible.stamp).not.toBe(load.stamp);
        expect(newlyVisible.profiles.map(({ id }) => id)).toEqual([
          "new",
          "other",
          "work",
        ]);
        const scopedAtLoad = { ...scoped, position: load.position };
        expect(
          decodeCatalog(
            (
              await http.call("GET", `${catalog}&${known(scopedAtLoad)}`, 200, {
                authorization: scope,
              })
            ).body,
          ),
        ).toEqual({
          unchanged: true,
          day: scoped.day,
          stamp: scoped.stamp,
          position: load.position,
        });
        const future = {
          ...newlyVisible,
          position: {
            ...newlyVisible.position,
            seq: newlyVisible.position.seq + 1,
          },
        };
        expect(
          changed(
            (await http.call("GET", `${catalog}&${known(future)}`, 200)).body,
          ),
        ).toEqual(newlyVisible);
        expect(
          (await http.call("GET", `${catalog}&known_seq=0`, 400)).body,
        ).toMatchObject({
          code: "invalid_args",
          exit_code: 2,
          message:
            "known_generation, known_seq, known_day and known_stamp go together; send all four from an earlier reply, or none.",
        });
        const emptyPath = `/profiles/new/catalog?${clock}`;
        const empty = changed((await http.call("GET", emptyPath, 200)).body);
        expect([empty.projects, empty.tags, empty.tasks]).toEqual([[], [], []]);
        expect(empty.view.groups).toEqual(
          ["P1", "P2", "P3", "P4"].map((name) => ({ name, task_ids: [] })),
        );
        expect(
          decodeCatalog(
            (await http.call("GET", `${emptyPath}&${known(empty)}`, 200)).body,
          ),
        ).toEqual({
          unchanged: true,
          position: empty.position,
          day: empty.day,
          stamp: empty.stamp,
        });
      }),
  );

  it(
    "keeps standalone order by id and Catalog's default and Dependency orders",
    { timeout: 15000 },
    () =>
      stock(async (http) => {
        const due_at = date("2099-05-31");
        const light = await http.write("POST", tasks, {
          title: "Light",
          priority: "P4",
          energy: 1,
          due_at,
        });
        const heavy = await http.write("POST", tasks, {
          title: "Heavy",
          priority: "P2",
          energy: 5,
          due_at,
        });
        const blocked = await http.write("POST", tasks, {
          title: "Dependent",
          priority: "P1",
          energy: 2,
          due_at,
          depends_on: [heavy.id],
        });
        const ordered = async (query: string) =>
          changed(
            (await http.call("GET", `${catalog}&tasks=matching${query}`, 200))
              .body,
          );
        expect((await ordered("")).tasks.map(({ id }) => id)).toEqual([
          blocked.id,
          heavy.id,
          light.id,
        ]);
        const topo = await ordered("&order=topo");
        expect(topo.view.groups).toEqual([
          {
            name: "Dependency order",
            task_ids: [heavy.id, blocked.id, light.id],
          },
        ]);
        expect(topo.tasks[1]).toMatchObject({
          id: blocked.id,
          depends_on: [heavy.id],
          blocks: [],
          ready: false,
          blocked: true,
          open_blocker_count: 1,
          remaining_energy: { energy: 7, unweighted: 0 },
        });
        expect((await ordered("&order=lightest")).view.groups).toEqual([
          {
            name: "Lightest first",
            task_ids: [light.id, heavy.id, blocked.id],
          },
        ]);
        expect(
          (await ordered("&view=today&order=lightest")).tasks.map(
            ({ id }) => id,
          ),
        ).toEqual([blocked.id, heavy.id, light.id]);
        expect(
          (await ordered("&blocked=true")).tasks.map(({ id }) => id),
        ).toEqual([blocked.id]);
        expect(
          (await ordered("&ready=true")).tasks.map(({ id }) => id),
        ).toEqual([heavy.id, light.id]);
        expect(
          idsOf(
            decodeView(
              (await http.call("GET", `${base}/views/overdue?${clock}`, 200))
                .body,
            ),
          ),
        ).toEqual([["Overdue", [blocked.id, heavy.id, light.id].sort()]]);
      }),
  );

  it(
    "keeps four-digit clocks, spill membership by Task id and exact raw now",
    { timeout: 15000 },
    () =>
      stock(async (http) => {
        const low = ["0000-01-01T00:30:00Z", "America/New_York"] as const;
        const high = [
          "9999-12-31T23:30:00.123456Z",
          "Pacific/Kiritimati",
        ] as const;
        const ordinary = await http.write("POST", tasks, {
          title: "ordinary",
          due_at: date("2099-06-01"),
        });
        const early = await http.write("POST", tasks, {
          title: "early-date",
          due_at: date("0009-01-01"),
        });
        const before = await http.write("POST", tasks, {
          title: "before-min",
          due_at: instant(...low),
        });
        const after = await http.write("POST", tasks, {
          title: "after-max",
          due_at: instant(...high),
        });
        const modern = changed(
          (
            await http.call(
              "GET",
              `${catalog}&view=overdue&tasks=matching`,
              200,
            )
          ).body,
        );
        expect(modern.tasks.map(({ id }) => id)).toEqual([before.id, early.id]);
        for (const year of ["0009", "0010"]) {
          const now = `${year}-06-01T00:00:00.123456Z`;
          const uri = `${base}/catalog?${new URLSearchParams({ now, time_zone: "UTC" })}`;
          expect(
            changed((await http.call("GET", uri, 200)).body),
          ).toMatchObject({ day: `${year}-06-01`, now });
        }
        for (const [[now, time_zone], overdue, due] of [
          [low, [], before.id],
          [high, [before.id, early.id, ordinary.id].sort(), after.id],
        ] as const) {
          const q = new URLSearchParams({ now, time_zone });
          for (const p of [base, "/profiles/other"]) {
            const view = decodeView(
              (await http.call("GET", `${p}/views/today?${q}`, 200)).body,
            );
            expect(view.now).toBe(now);
            expect(idsOf(view)).toEqual(
              p === base
                ? [
                    ["Overdue", overdue],
                    ["Due today", [due]],
                    ["Scheduled today", []],
                  ]
                : [
                    ["Overdue", []],
                    ["Due today", []],
                    ["Scheduled today", []],
                  ],
            );
            expect(
              (await http.call("GET", `${p}/catalog?${q}`, 400)).body,
            ).toMatchObject({
              exit_code: 2,
              code: "invalid_args",
              message:
                "The planning day in this time zone must be between 0000-01-01 and 9999-12-31.",
            });
          }
        }
      }),
  );

  it(
    "applies the Catalog spill only to a present authorized Profile",
    { timeout: 15000 },
    () =>
      stock(async (http) => {
        const scope = (await http.token("scope", "work", "read-only"))
          .credential;
        const revoked = (await http.token("revoked", null, "read-only"))
          .credential;
        await http.call("DELETE", "/auth/tokens/revoked", 204);
        for (const [now, time_zone] of [
          ["0000-01-01T00:30:00Z", "America/New_York"],
          ["9999-12-31T23:30:00.123456Z", "Pacific/Kiritimati"],
        ] as const) {
          const params = new URLSearchParams({ now, time_zone });
          expect(
            (await http.call("GET", `/profiles/never/catalog?${params}`, 404))
              .body,
          ).toMatchObject({ code: "not_found", exit_code: 3 });
          expect(
            (
              await http.call("GET", `/profiles/other/catalog?${params}`, 403, {
                authorization: scope,
              })
            ).body,
          ).toMatchObject({ _tag: "Forbidden", message: "profile_scope" });
          for (const [authorization, message] of [
            ["tok_invalid", "invalid_credential"],
            [revoked, "revoked"],
          ] as const) {
            expect(
              (
                await http.call("GET", `${base}/catalog?${params}`, 401, {
                  authorization,
                })
              ).body,
            ).toMatchObject({ _tag: "Unauthorized", message });
            expect(
              (
                await http.call(
                  "GET",
                  `${base}/catalog?now=${now}&time_zone=Nope`,
                  400,
                  { authorization },
                )
              ).body,
            ).toMatchObject({
              code: "invalid_args",
              message:
                'Unknown time zone "Nope"; send an IANA name such as America/Bogota.',
            });
          }
        }
      }),
  );
});
