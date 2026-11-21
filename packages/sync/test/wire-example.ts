import { Bootstrap, Patch } from "@todo/contract";
import {
  advanceProfile,
  buildBootstrap,
  buildRollover,
  deriveProfile,
  type ProfileCut,
} from "@todo/sync";
import { Schema } from "effect";
import {
  bootstrap,
  newZone,
  nextDay,
} from "../../contract/test/sync/fixtures.ts";
import {
  committed,
  cursor,
  historyTask,
  invisible,
} from "./replay-fixtures.ts";

const decodeBootstrap = Schema.decodeUnknownSync(Bootstrap, {
  onExcessProperty: "error",
});
const decodePatch = Schema.decodeUnknownSync(Patch, {
  onExcessProperty: "error",
});

export function wireExample() {
  const seed = decodeBootstrap(bootstrap);
  const cut: ProfileCut = {
    profile: seed.catalog.profile,
    projects: seed.catalog.projects.map(
      ({ open_task_count: _, ...row }) => row,
    ),
    tags: seed.catalog.tags.map(({ open_task_count: _, ...row }) => row),
    tasks: seed.tasks,
    dependencies: seed.dependencies,
    series: seed.series ?? [],
    view_clock: seed.view_clock,
  };
  const position = { cursor: seed.cursor, through: seed.through };
  const draft = cut.tasks.find((row) => row.id === "draft");
  if (!draft) throw new Error("Missing literal draft");
  const before = historyTask(draft);
  const removed = advanceProfile({
    cut,
    position,
    cursor: cursor("cut-yellow"),
    generation: seed.through.generation,
    entry: committed(7, {
      kind: "TaskDeleted",
      before,
      after: { ...before, deleted_at: before.updated_at, row_version: 2 },
    }),
  });
  if (removed.kind !== "patch") throw new Error("Expected Delete Patch");
  const empty = advanceProfile({
    cut: { ...removed.facts, view_clock: cut.view_clock },
    position: removed.patch,
    cursor: cursor("cut-green"),
    generation: seed.through.generation,
    entry: invisible(12),
  });
  if (empty.kind !== "patch")
    throw new Error("Expected invisible commit Patch");
  const day = decodePatch(nextDay);
  const zone = decodePatch(newZone);
  const rollover = buildRollover({
    cut,
    position,
    cursor: day.cursor,
    view_clock: day.view_clock,
  });
  const zoneRollover = buildRollover({
    cut: { ...cut, view_clock: day.view_clock },
    position: { ...position, cursor: rollover.cursor },
    cursor: zone.cursor,
    view_clock: zone.view_clock,
  });
  const afterDelete = deriveProfile({
    ...removed.facts,
    view_clock: cut.view_clock,
  });
  return {
    seed: decodeBootstrap(
      buildBootstrap({ ...seed, series: cut.series }, position),
    ),
    removed: decodePatch(removed.patch),
    empty: decodePatch(empty.patch),
    final: decodeBootstrap(
      buildBootstrap({ ...empty.patch, ...afterDelete }, empty.patch),
    ),
    rollover: decodePatch(rollover),
    zoneRollover: decodePatch(zoneRollover),
  };
}
