import {
  type Bootstrap,
  type Cursor,
  GraphRow,
  type Patch,
  ProfileCatalog,
  SeriesRule,
  type ViewClock,
} from "@todo/contract";
import { Task } from "@todo/domain";
import { Schema } from "effect";
import {
  deriveProfile,
  type ProfileCut,
  type ProfileProjection,
} from "../projection/derive.ts";
import { edgeKey } from "../projection/edge-key.ts";

export type CutPosition = Pick<Bootstrap, "cursor" | "through">;
export type PositionedProjection = ProfileProjection & CutPosition;
type PatchValues = Omit<ProfileProjection, "catalog">;

const sameTask = Schema.toEquivalence(Task);
const sameGraphRow = Schema.toEquivalence(GraphRow);
const sameCatalog = Schema.toEquivalence(ProfileCatalog);
const sameSeries = Schema.toEquivalence(SeriesRule);

function samePlanningDay(a: ViewClock, b: ViewClock): boolean {
  return a.day === b.day && a.time_zone === b.time_zone;
}

function difference<Row, Key>(
  before: readonly Row[],
  after: readonly Row[],
  key: (row: Row) => Key,
  same: (a: Row, b: Row) => boolean,
) {
  const oldRows = new Map(before.map((row) => [key(row), row]));
  const newKeys = new Set<Key>();
  const upserted = after.filter((row) => {
    const id = key(row);
    newKeys.add(id);
    const old = oldRows.get(id);
    return old === undefined || !same(old, row);
  });
  const removed = before.filter((row) => !newKeys.has(key(row)));
  return { upserted, removed };
}

export function buildBootstrap(
  {
    profile_id,
    view_clock,
    tasks,
    dependencies,
    graph,
    catalog,
    series,
  }: ProfileProjection,
  { cursor, through }: CutPosition,
): Bootstrap {
  return {
    kind: "bootstrap",
    profile_id,
    view_clock,
    tasks,
    dependencies,
    graph,
    catalog,
    series,
    cursor,
    through,
  };
}

function changesBetween(before: PatchValues, after: PatchValues) {
  const tasks = difference(
    before.tasks,
    after.tasks,
    (row) => row.id,
    sameTask,
  );
  const graph = difference(
    before.graph,
    after.graph,
    (row) => row.task_id,
    sameGraphRow,
  );
  const dependencies = difference(
    before.dependencies,
    after.dependencies,
    edgeKey,
    () => true,
  );
  const series = difference(
    before.series,
    after.series,
    (row) => row.id,
    sameSeries,
  );
  return {
    tasks: {
      upserted: tasks.upserted,
      removed: tasks.removed.map((row) => row.id),
    },
    dependencies: {
      added: dependencies.upserted,
      removed: dependencies.removed,
    },
    graph: {
      upserted: graph.upserted,
      removed: graph.removed.map((row) => row.task_id),
    },
    ...(series.upserted.length || series.removed.length
      ? {
          series: {
            upserted: series.upserted,
            removed: series.removed.map(({ id }) => id),
          },
        }
      : {}),
  };
}

/** Compare absolute values at two authorized cuts across one committed operation. */
export function buildPatch({
  before,
  after,
}: {
  readonly before: PositionedProjection;
  readonly after: PositionedProjection;
}): Patch {
  return operationPatch(
    before,
    after,
    sameCatalog(before.catalog, after.catalog) ? undefined : after.catalog,
  );
}

export function operationPatch(
  before: PatchValues & CutPosition,
  after: PatchValues & CutPosition,
  catalog?: ProfileCatalog,
): Patch {
  if (
    before.profile_id !== after.profile_id ||
    before.through.generation !== after.through.generation ||
    !Number.isSafeInteger(after.through.seq) ||
    after.through.seq <= before.through.seq ||
    after.through.seq < 1 ||
    before.cursor === after.cursor ||
    !samePlanningDay(before.view_clock, after.view_clock)
  )
    throw new RangeError("Inconsistent operation Patch cuts");

  return {
    kind: "patch",
    profile_id: after.profile_id,
    through: after.through,
    predecessor: before.cursor,
    cursor: after.cursor,
    view_clock: after.view_clock,
    ...changesBetween(before, after),
    ...(catalog === undefined ? {} : { catalog }),
  };
}

/** The caller supplies a Cursor bound to the new day and zone at the same position. */
export function buildRollover({
  cut,
  position,
  cursor,
  view_clock,
}: {
  readonly cut: ProfileCut;
  readonly position: CutPosition;
  readonly cursor: Cursor;
  readonly view_clock: ViewClock;
}): Patch {
  if (cursor === position.cursor || samePlanningDay(cut.view_clock, view_clock))
    throw new RangeError("Inconsistent rollover Patch cuts");
  const before = deriveProfile(cut);
  const after = deriveProfile({ ...cut, view_clock });
  const changes = changesBetween(before, after);
  if (
    Object.values(changes).some((rows) =>
      Object.values(rows).some((delta) => delta.length > 0),
    )
  )
    throw new RangeError("Rollover changed values outside the Catalog");
  return {
    kind: "patch",
    profile_id: after.profile_id,
    predecessor: position.cursor,
    cursor,
    through: position.through,
    view_clock,
    ...changes,
    catalog: after.catalog,
  };
}
