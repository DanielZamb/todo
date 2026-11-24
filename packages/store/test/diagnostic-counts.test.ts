import { expect, it } from "@effect/vitest";
import {
  readAttachmentFacts,
  readEntityCounts,
  readTableCounts,
} from "../src/diagnostics/counts.ts";
import { diagnosticDatabase } from "./diagnostic-database.ts";

const deleted = (profile: string) => ({
  kind: "ProfileDeleted",
  entity_version: 1,
  occurred_at: "2026-11-21T13:00:00.000Z",
  profile,
});

it("counts the rows of every table, sorted by name, the bookkeeping table and a quoted name included", () => {
  const { db, lease, profile, task } = diagnosticDatabase();
  profile("work");
  profile("home");
  task("t1", "work");
  db.exec(
    'CREATE TABLE "we""ird" (x INTEGER); INSERT INTO "we""ird" VALUES (1), (2), (3);',
  );
  const counts = readTableCounts(lease);
  expect(counts.map(({ name }) => name)).toEqual(
    [...counts.map(({ name }) => name)].sort(),
  );
  const byName = Object.fromEntries(
    counts.map(({ name, count }) => [name, count]),
  );
  expect(byName.profiles).toBe(2);
  expect(byName.tasks).toBe(1);
  expect(byName.projects).toBe(0);
  expect(byName['we"ird']).toBe(3);
  expect(Object.keys(byName)).toContain("sqlite_sequence");
});

it("counts, per Profile, its Tasks, Projects, Tags, Series and the Tasks that are occurrences, ordered by id", () => {
  const { lease, profile, task, project, tag, series } = diagnosticDatabase();
  profile("work");
  profile("home");
  task("w1", "work");
  task("w2", "work", { occurrence: { series_id: "s1" } });
  task("w3", "work", { deleted_at: "2026-11-20T00:00:00.000Z" });
  task("h1", "home");
  project("p1", "work");
  project("p2", "work");
  tag("g1", "home");
  series("s1", "work");
  expect(readEntityCounts(lease)).toEqual({
    profiles: [
      {
        profile: "home",
        tasks: 1,
        projects: 0,
        tags: 1,
        series: 0,
        occurrences: 0,
      },
      {
        profile: "work",
        tasks: 3,
        projects: 2,
        tags: 0,
        series: 1,
        occurrences: 1,
      },
    ],
    omitted: 0,
  });
});

it("leaves out a Profile whose deletion is committed, and not one whose deletion was rejected", () => {
  const { lease, profile, task, operation } = diagnosticDatabase();
  profile("gone");
  profile("kept");
  profile("tried");
  task("g1", "gone");
  operation(deleted("gone"), { profile: "gone" });
  operation(deleted("tried"), { profile: "tried", outcome: "rejected" });
  expect(
    readEntityCounts(lease).profiles.map(({ profile }) => profile),
  ).toEqual(["kept", "tried"]);
});

it("lists at most the limit and says how many Profiles it left out", () => {
  const { lease, profile } = diagnosticDatabase();
  for (const id of ["a", "b", "c", "d", "e"]) profile(id);
  const result = readEntityCounts(lease, 3);
  expect(result.profiles.map(({ profile }) => profile)).toEqual([
    "a",
    "b",
    "c",
  ]);
  expect(result.omitted).toBe(2);
  expect(readEntityCounts(lease).omitted).toBe(0);
});

it("counts the Attachments on Tasks and the Tasks with an external id", () => {
  const { lease, profile, task } = diagnosticDatabase();
  profile("work");
  task("a", "work", { attachments: [{ id: "1" }, { id: "2" }] });
  task("b", "work", { attachments: [{ id: "3" }], external_id: "x-1" });
  task("c", "work", { external_id: "x-2" });
  task("d", "work");
  expect(readAttachmentFacts(lease)).toEqual({
    attachments: 3,
    external_id_tasks: 2,
  });
});

it("counts nothing in an empty database", () => {
  const { lease } = diagnosticDatabase();
  expect(readEntityCounts(lease)).toEqual({ profiles: [], omitted: 0 });
  expect(readAttachmentFacts(lease)).toEqual({
    attachments: 0,
    external_id_tasks: 0,
  });
});
