import { createHash } from "node:crypto";
import type { CalendarDate, Profile, ProfileId } from "@todo/domain";
import { Schema } from "effect";
import {
  materializeDependencies,
  readDependencyRows,
} from "../projection/dependencies.ts";
import {
  materializeProjects,
  materializeTags,
  readProjectRows,
  readTagRows,
} from "../projection/task-definitions.ts";
import { materializeTasks, readVisibleTaskRows } from "../projection/tasks.ts";
import {
  type PublicPosition,
  readPublicPosition,
} from "../sqlite/generation.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { readProfileList } from "./list-profiles.ts";

export type CatalogKnown = {
  readonly generation: string;
  readonly seq: number;
  readonly day: CalendarDate;
  readonly stamp: string;
};

const schemaVersion = Schema.decodeUnknownSync(
  Schema.Struct({ user_version: Schema.Int }),
);

function stampOf(version: number, profiles: readonly Profile[]) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        version,
        profiles.map(({ id, name, created_at, updated_at }) => [
          id,
          name,
          created_at,
          updated_at,
        ]),
      ]),
    )
    .digest("hex");
}

function canReuse(
  known: CatalogKnown | undefined,
  position: PublicPosition,
  day: CalendarDate,
  stamp: string,
  lease: ReadLease,
) {
  return (
    known !== undefined &&
    known.generation === position.generation &&
    known.day === day &&
    known.stamp === stamp &&
    known.seq <= position.seq &&
    lease.all(
      "SELECT seq FROM op_log WHERE seq > ? AND outcome = 'committed' LIMIT 1",
      known.seq,
    ).length === 0
  );
}

export function readCatalog(
  lease: ReadLease,
  profile: Profile,
  scope: ProfileId | null,
  day: CalendarDate,
  known: CatalogKnown | undefined,
) {
  const profiles = readProfileList(lease, scope, false);
  return lease.measureRead(
    {
      stage: "database",
      metadata: { operation: "reads.catalog", statement: "store.read" },
    },
    () => {
      const position = readPublicPosition(lease);
      const [version] = lease.all(
        "SELECT user_version FROM pragma_user_version()",
      );
      const stamp = stampOf(schemaVersion(version).user_version, profiles);
      if (canReuse(known, position, day, stamp, lease))
        return { unchanged: true, position, day, stamp } as const;

      return {
        unchanged: false,
        position,
        day,
        stamp,
        profiles,
        rows: {
          profile,
          tasks: readVisibleTaskRows(lease, profile.id),
          projects: readProjectRows(lease, profile.id),
          tags: readTagRows(lease, profile.id),
          dependencies: readDependencyRows(lease, profile.id),
        },
      } as const;
    },
  );
}

type CatalogRows = Extract<
  ReturnType<typeof readCatalog>,
  { unchanged: false }
>["rows"];

export function materializeCatalogFacts(rows: CatalogRows) {
  return {
    profile: rows.profile,
    tasks: materializeTasks(rows.tasks),
    projects: materializeProjects(rows.projects),
    tags: materializeTags(rows.tags),
    dependencies: materializeDependencies(rows.dependencies),
  };
}
