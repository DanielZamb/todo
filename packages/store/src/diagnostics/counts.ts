import { ProfileId } from "@todo/domain";
import { Schema } from "effect";
import { liveProfile } from "../authority/profiles.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

/** How many Profiles Diagnostics counts entities for; the rest are counted, not listed. */
export const diagnosticEntityLimit = 128;

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const decodeTables = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ name: Schema.NonEmptyString })),
);
const decodeCount = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ count })),
);

export interface TableCount {
  readonly name: string;
  readonly count: number;
}

/**
 * Every table the database holds, by name, with its row count: all of them,
 * the SQLite bookkeeping table `sqlite_sequence` included, as candidate 15 did
 * (`store/diagnostics.ts:227-240`).
 */
export function readTableCounts(reader: ReadLease): readonly TableCount[] {
  return decodeTables(
    reader.all(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    ),
  ).map(({ name }) => ({
    name,
    count:
      decodeCount(
        reader.all(
          `SELECT count(*) AS count FROM "${name.replaceAll('"', '""')}"`,
        ),
      )[0]?.count ?? 0,
  }));
}

const EntityCount = Schema.Struct({
  profile: ProfileId,
  tasks: count,
  projects: count,
  tags: count,
  series: count,
  occurrences: count,
});
export type EntityCount = typeof EntityCount.Type;
const decodeEntities = Schema.decodeUnknownSync(Schema.Array(EntityCount));

/**
 * For each Profile that is not deleted, ordered by id and at most `limit`: its
 * rows of Tasks, Projects, Tags and Series, and the Tasks that are occurrences
 * of a Series. `count(*)` of the rows, as candidate 15 (`:271-275`), so a
 * Task row that is soft-deleted is counted. `omitted` is how many more Profiles
 * there are than were listed.
 */
export function readEntityCounts(
  reader: ReadLease,
  limit = diagnosticEntityLimit,
) {
  const profiles = decodeEntities(
    reader.all(
      `SELECT id AS profile,
        (SELECT count(*) FROM tasks WHERE profile_id = profiles.id) AS tasks,
        (SELECT count(*) FROM projects WHERE profile_id = profiles.id) AS projects,
        (SELECT count(*) FROM tags WHERE profile_id = profiles.id) AS tags,
        (SELECT count(*) FROM series WHERE profile_id = profiles.id) AS series,
        (SELECT count(*) FROM tasks WHERE profile_id = profiles.id
           AND json_extract(payload, '$.occurrence') IS NOT NULL) AS occurrences
       FROM profiles WHERE ${liveProfile} ORDER BY id LIMIT ?`,
      limit,
    ),
  );
  const total =
    decodeCount(
      reader.all(`SELECT count(*) AS count FROM profiles WHERE ${liveProfile}`),
    )[0]?.count ?? 0;
  return { profiles, omitted: Math.max(0, total - profiles.length) };
}

/**
 * The Attachments on Tasks, one per entry of every Task's `attachments`, and
 * the Tasks that carry an `external_id`. Candidate 15 `:408-420`.
 */
export function readAttachmentFacts(reader: ReadLease) {
  const [attachments] = decodeCount(
    reader.all(
      "SELECT count(*) AS count FROM tasks, json_each(tasks.payload, '$.attachments')",
    ),
  );
  const [external] = decodeCount(
    reader.all(
      "SELECT count(*) AS count FROM tasks WHERE json_extract(payload, '$.external_id') IS NOT NULL",
    ),
  );
  return {
    attachments: attachments?.count ?? 0,
    external_id_tasks: external?.count ?? 0,
  };
}
