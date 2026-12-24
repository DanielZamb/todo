import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_RECURRENCE_STORE_BINARY;
const isolation = process.env.TODO_APPEND_TEST_ISOLATION;

it.skipIf(!binary || !isolation)(
  "migrates committed Series, uses the scoped index and rolls failed projection writes back",
  () => {
    const root = createScratchDirectory("m54-store-");
    try {
      const result = spawnSync(
        "/usr/bin/sandbox-exec",
        [
          "-f",
          isolation ?? "",
          binary ?? "",
          "recurrence",
          join(root.path, "todo.db"),
        ],
        {
          cwd: root.path,
          env: {
            PATH: process.env.PATH,
            HOME: root.path,
            USERPROFILE: root.path,
            TMPDIR: root.path,
          },
          encoding: "utf8",
          timeout: 50_000,
        },
      );
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        engine: { version: "3.54.1" },
        schema: [{ user_version: 10 }],
        definitions: [
          { id: "dated", profile_id: "work", version: 1, deleted_at: null },
          {
            id: "deleted",
            profile_id: "work",
            version: 2,
            deleted_at: "2026-11-21T11:23:14Z",
          },
          {
            id: "legacy-series:clock",
            profile_id: "work",
            version: 1,
            deleted_at: null,
          },
          {
            id: "legacy-series:detached",
            profile_id: "work",
            version: 1,
            deleted_at: null,
          },
          {
            id: "legacy-series:legacy",
            profile_id: "work",
            version: 1,
            deleted_at: null,
          },
          {
            id: "legacy-series:ordinary",
            profile_id: "home",
            version: 1,
            deleted_at: null,
          },
          {
            id: "legacy-series:retained",
            profile_id: "work",
            version: 1,
            deleted_at: null,
          },
          { id: "old-clock", profile_id: "work", version: 1, deleted_at: null },
          { id: "redacted", profile_id: "work", version: 1, deleted_at: null },
        ],
        plan: [
          {
            detail:
              "SEARCH tasks USING INDEX tasks_visible_series (profile_id=? AND <expr>=?)",
          },
        ],
        completed: [
          { series: "dated", day: "2026-03-08" },
          { series: "legacy-series:legacy", day: "2026-03-07" },
        ],
        editedClocks: [
          { kind: "instant", utc: "2026-10-26T09:00:00Z", time_zone: "UTC" },
          { kind: "instant", utc: "2026-10-27T18:00:00Z", time_zone: "UTC" },
        ],
        retainedLimits: { kept: "Committed", increased: "Refused" },
        rollback: { finish: "Failed", edit: "Failed" },
      });
    } finally {
      root.remove();
    }
  },
  60_000,
);
