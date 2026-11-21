import {
  SearchTooBroad,
  TaskSearchWork,
  taskSearchExecution,
} from "@todo/domain";
import { createPreparedFields } from "../src/query/prepared-fields.ts";
import { searchRows } from "../src/query/search-rows.ts";
import { type Check, task, work } from "./sync-fixture.ts";

export async function searchPaths(check: Check) {
  const tasks = [
    task("z", work.id, { title: "🧭 Straße", description: "Café Straße" }),
    task("a", work.id, { title: "STRASSE Straße" }),
    task("c", work.id, { title: "Unrelated" }),
  ];
  const signal = new AbortController().signal;
  for (const sourceUnits of [0, 10, 512]) {
    const prepared = createPreparedFields({
      fields: 16,
      sourceUnits,
      preparedUnits: 512,
    });
    await prepared.prepare(tasks, signal);
    check(
      tasks.flatMap((row) =>
        ["title", "description"].map(
          (field) =>
            prepared.get(row, field === "title" ? "title" : "description") !==
            undefined,
        ),
      ),
      sourceUnits === 0
        ? [false, false, false, false, false, false]
        : sourceUnits === 10
          ? [true, false, false, false, true, false]
          : [true, true, true, false, true, false],
    );
    const execution = taskSearchExecution();
    const rows = await searchRows({
      tasks,
      text: "strasse",
      prepared,
      execution,
      signal,
    });
    check(
      rows.map(({ id, search_matches }) => [id, search_matches]),
      [
        [
          "z",
          [
            { field: "title", start: 3, end: 9 },
            { field: "description", start: 6, end: 12 },
          ],
        ],
        [
          "a",
          [
            { field: "title", start: 0, end: 7 },
            { field: "title", start: 8, end: 14 },
          ],
        ],
      ],
    );
    check(
      [
        execution.work.preparedUnits,
        execution.work.clauseVisits,
        execution.work.damerauCells,
        execution.work.units,
      ],
      [46, 6, 5, 47.1],
    );
    const bounded = { ...taskSearchExecution(), work: new TaskSearchWork(30) };
    const refused = await searchRows({
      tasks,
      text: "strasse",
      prepared,
      execution: bounded,
      signal,
    }).catch((error: unknown) => error);
    check(
      refused instanceof SearchTooBroad
        ? [refused.code, refused.work]
        : refused,
      ["search_too_broad", 37.3],
    );
  }
}
