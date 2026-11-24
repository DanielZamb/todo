import { randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  binary,
  type Http,
  type Manifest,
  plant,
  snapshotFixture,
  sqlite,
} from "./fixtures/snapshot-http.ts";

const MARKER = "M64_PRIVATE_PURGE_MARKER";
const at = (profile: string, id?: string) =>
  `/profiles/${profile}/tasks${id === undefined ? "" : `/${id}`}`;
const notFound = [404, "NotFound"];

// Candidate 15 answers these the same way at every stage (stock-c15 receipts
// c15-purge-wire.jsonl, labels live-after-purge-*, restored-*, reopened-*).
const purged = {
  show: notFound,
  history: [200],
  revert: [422, "InvalidTask", "task_purged"],
  reopen: notFound,
  complete: notFound,
  edit: notFound,
  delete: notFound,
  copy: notFound,
  move: notFound,
  dependOnIt: [422, "dependency_profile_mismatch"],
  createDependingOnIt: [422, "dependency_profile_mismatch"],
  purgeAgain: notFound,
};

const journalOf = (snapshots: string) => join(snapshots, "purged.json");
const readJournal = (snapshots: string) =>
  JSON.parse(readFileSync(journalOf(snapshots), "utf8"));
const storageFailure = {
  _tag: "InternalError",
  message: "Storage operation failed",
};
const stoppedBy = (snapshot: string) => ({
  _tag: "InvalidTask",
  exit_code: 2,
  exit_meaning: "validation or usage",
  message: `Snapshot ${snapshot} checksum mismatch; Purge stopped`,
  code: "invalid_snapshot",
  details: { snapshot_id: snapshot },
});

async function deletedTarget(http: Http, label = "target") {
  const target = await http.write("POST", at("work"), {
    title: `${label} ${MARKER}`,
    description: `${MARKER} description`,
    tag_names: [`tag ${MARKER}`],
  });
  const deleted = await http.write(
    "DELETE",
    `${at("work", target.id)}?from_version=1`,
  );
  return { target, deleted };
}

const purgeRequest = (
  http: Http,
  { target, deleted }: Awaited<ReturnType<typeof deletedTarget>>,
  status: number,
) =>
  http.call("POST", `${at("work", target.id)}/purge`, status, {
    payload: { from_version: deleted.version },
  });

async function historyOf(http: Http, id: string) {
  return (await http.call("GET", `${at("work", id)}/history`, 200)).body as {
    seq: number;
    event: { kind: string };
  }[];
}

function holders(snapshots: string, database: string) {
  const holds = (...files: string[]) =>
    files.filter(
      (file) => existsSync(file) && readFileSync(file).includes(MARKER),
    );
  return {
    holds,
    marked: () => [
      ...holds(database, `${database}-wal`),
      ...readdirSync(snapshots)
        .filter((name) => name.endsWith(".sqlite"))
        .flatMap((name) => holds(join(snapshots, name))),
    ],
  };
}

describe.skipIf(!binary)(
  "packaged Purge with Snapshots and Restore",
  { timeout: 30_000 },
  () => {
    it("never brings a Purged Task back, from a redacted copy, an older Snapshot, an unredacted backup or an older database", async () => {
      await snapshotFixture(async ({ http, database, snapshots, restart }) => {
        const fingerprints = (...files: string[]) =>
          files.filter(
            (file) => existsSync(file) && readFileSync(file).includes(MARKER),
          );
        const marked = () => [
          ...fingerprints(database, `${database}-wal`),
          ...readdirSync(snapshots)
            .filter((name) => name.endsWith(".sqlite"))
            .flatMap((name) => fingerprints(join(snapshots, name))),
        ];
        const early = (
          await http.call("POST", "/snapshots", 200, {
            payload: { reason: "before the target existed" },
          })
        ).body as Manifest;
        const neighbour = await http.write("POST", at("work"), {
          title: "neighbour",
        });
        const target = await http.write("POST", at("work"), {
          title: `target ${MARKER}`,
          description: `${MARKER} description`,
          project_name: `project ${MARKER}`,
          tag_names: [`tag ${MARKER}`],
        });
        const deleted = await http.write(
          "DELETE",
          `${at("work", target.id)}?from_version=1`,
        );
        const history = (
          await http.call("GET", `${at("work", target.id)}/history`, 200)
        ).body as {
          seq: number;
          event: { kind: string };
        }[];
        const deletion = [...history]
          .reverse()
          .find(({ event }) => event.kind === "TaskDeleted");
        const pre = (
          await http.call("POST", "/snapshots", 200, {
            payload: { reason: "before purge" },
          })
        ).body as Manifest;
        const backup = {
          sqlite: join(snapshots, "..", "backup.sqlite"),
          manifest: join(snapshots, "..", "backup.json"),
        };
        copyFileSync(pre.path, backup.sqlite);
        copyFileSync(join(snapshots, `${pre.id}.json`), backup.manifest);
        expect(marked()).toContain(pre.path);

        const probes = async (http: Http, current: Http = http) => {
          const call = async (
            method: string,
            path: string,
            payload?: object,
          ) => {
            const reply = await current.call(
              method,
              path,
              [200, 404, 422],
              payload === undefined ? {} : { payload },
            );
            const body = reply.body as {
              _tag?: string;
              code?: string;
              message?: string;
            };
            return reply.status === 200
              ? [200]
              : [
                  reply.status,
                  body._tag === "InvalidTask" || body.code === undefined
                    ? body._tag
                    : body.code,
                  ...(body._tag === "InvalidTask" ? [body.message] : []),
                ];
          };
          const version = deleted.version;
          return {
            show: await call("GET", at("work", target.id)),
            history: await call("GET", `${at("work", target.id)}/history`),
            revert: await call("POST", `${at("work", target.id)}/revert`, {
              from_version: version,
              seq: deletion?.seq,
            }),
            reopen: await call("POST", `${at("work", target.id)}/transition`, {
              from_version: version,
              action: "reopen",
            }),
            complete: await call(
              "POST",
              `${at("work", target.id)}/transition`,
              {
                from_version: version,
                action: "complete",
              },
            ),
            edit: await call("PATCH", at("work", target.id), {
              from_version: version,
              changes: { title: "revived" },
            }),
            delete: await call(
              "DELETE",
              `${at("work", target.id)}?from_version=${version}`,
            ),
            copy: await call("POST", `${at("work", target.id)}/copy`, {
              from_version: version,
              destination_profile: "play",
            }),
            move: await call("POST", `${at("work", target.id)}/move`, {
              from_version: version,
              destination_profile: "play",
            }),
            dependOnIt: await call(
              "POST",
              `${at("work", neighbour.id)}/dependencies`,
              { from_version: 1, blocker_id: target.id },
            ),
            createDependingOnIt: await call("POST", at("work"), {
              title: "depends",
              depends_on: [target.id],
            }),
            purgeAgain: await call("POST", `${at("work", target.id)}/purge`, {
              from_version: version,
            }),
          };
        };

        expect(
          (
            await http.call("POST", `${at("work", target.id)}/purge`, 200, {
              payload: { from_version: deleted.version },
            })
          ).body,
        ).toMatchObject({ status: "deleted" });
        // Purge redacts the live database, its WAL and every stored Snapshot.
        expect(marked()).toEqual([]);
        expect(await probes(http)).toEqual(purged);
        // Approved difference from candidate 15, which writes the journal only
        // at Restore: the Purge writes it too (P1 7fd79a4f, ADR-0018 addendum).
        expect(
          JSON.parse(readFileSync(join(snapshots, "purged.json"), "utf8")),
        ).toEqual([target.id]);

        // 1. The redacted copy taken before the Purge.
        await http.call("POST", `/snapshots/${pre.id}/restore`, 200, {
          payload: { dry_run: false },
        });
        expect(
          JSON.parse(readFileSync(join(snapshots, "purged.json"), "utf8")),
        ).toEqual([target.id]);
        expect(marked()).toEqual([]);
        expect(await probes(http)).toEqual(purged);

        // 2. A Snapshot older than the Task: there is no such History row to revert.
        await http.call("POST", `/snapshots/${early.id}/restore`, 200, {
          payload: { dry_run: false },
        });
        expect(marked()).toEqual([]);
        expect(await probes(http)).toEqual({ ...purged, revert: notFound });

        // 3. An unredacted backup is put back where the redacted copy was.
        copyFileSync(backup.sqlite, pre.path);
        copyFileSync(backup.manifest, join(snapshots, `${pre.id}.json`));
        expect(marked()).toEqual([pre.path]);
        const dry = (
          await http.call("POST", `/snapshots/${pre.id}/restore`, 200, {
            payload: { dry_run: true },
          })
        ).body as {
          task_counts: { profile: string; before: number; after: number }[];
        };
        expect(
          dry.task_counts.find(({ profile }) => profile === "work"),
        ).toMatchObject({ before: 0, after: 1 });
        expect(marked()).toEqual([pre.path]);
        await http.call("POST", `/snapshots/${pre.id}/restore`, 200, {
          payload: { dry_run: false },
        });
        // The restored database, and the stored copy itself, no longer hold it.
        expect(marked()).toEqual([]);
        expect(await probes(http)).toEqual(purged);

        // 4. A server that starts on an older database copy applies the journal first.
        const again = await restart(() => {
          rmSync(`${database}-wal`, { force: true });
          rmSync(`${database}-shm`, { force: true });
          copyFileSync(backup.sqlite, database);
        });
        expect(await probes(again.http)).toEqual(purged);
        expect(marked()).toEqual([]);
      });
    });

    it("redacts a Purged Task's History when an older database and WAL are swapped in, with no Restore", async () => {
      await snapshotFixture(async ({ http, database, snapshots, restart }) => {
        const { holds, marked } = holders(snapshots, database);
        const created = await deletedTarget(http);
        const older = join(snapshots, "..", "older.sqlite");
        copyFileSync(database, older);
        copyFileSync(`${database}-wal`, `${older}-wal`);
        expect(holds(older, `${older}-wal`)).not.toEqual([]);

        await purgeRequest(http, created, 200);
        // The Purge wrote the journal; nothing has been restored.
        expect(readJournal(snapshots)).toEqual([created.target.id]);
        expect(marked()).toEqual([]);

        let swapped: string[] = [];
        const again = await restart(() => {
          rmSync(`${database}-wal`, { force: true });
          rmSync(`${database}-shm`, { force: true });
          copyFileSync(older, database);
          copyFileSync(`${older}-wal`, `${database}-wal`);
          swapped = holds(database, `${database}-wal`);
        });
        // The older copy brought the text back, and it was gone before the
        // server's first response (restart's login): the open applied the journal.
        expect(swapped).not.toEqual([]);
        expect(marked()).toEqual([]);
        const rows = await historyOf(again.http, created.target.id);
        expect(JSON.stringify(rows)).not.toContain(MARKER);
        expect(
          rows.filter(({ event }) => event.kind === "TaskHistoryRedacted"),
        ).toHaveLength(2);
        await again.http.call("GET", at("work", created.target.id), 404);
        expect(readJournal(snapshots)).toEqual([created.target.id]);
      });
    });

    it("answers a Purge whose journal write failed with success, refuses writes meanwhile, heals the journal at the next open, and then restores a pre-Purge Snapshot redacted", async () => {
      await snapshotFixture(async ({ http, database, snapshots, restart }) => {
        const { marked } = holders(snapshots, database);
        const created = await deletedTarget(http);
        const pre = (
          await http.call("POST", "/snapshots", 200, {
            payload: { reason: "before purge" },
          })
        ).body as Manifest;
        const backup = {
          sqlite: join(snapshots, "..", "backup.sqlite"),
          manifest: join(snapshots, "..", "backup.json"),
        };
        copyFileSync(pre.path, backup.sqlite);
        copyFileSync(join(snapshots, `${pre.id}.json`), backup.manifest);

        // The fault: a directory where the journal belongs. The Purge commits
        // and its journal write cannot happen, as after a crash between them.
        mkdirSync(journalOf(snapshots));
        expect((await purgeRequest(http, created, 200)).body).toMatchObject({
          status: "deleted",
        });
        expect(statSync(journalOf(snapshots)).isDirectory()).toBe(true);
        await http.call("GET", at("work", created.target.id), 404);
        // Reads answer; the next write is refused like a full WAL refuses it.
        await http.call("GET", at("work"), 200);
        expect(
          (
            await http.call("POST", at("work"), 500, {
              payload: { title: "refused" },
            })
          ).body,
        ).toMatchObject(storageFailure);

        // Stopped with the journal still missing, then started: the open writes
        // it from purged_tasks before the server serves, so before any Restore.
        const again = await restart(() => rmdirSync(journalOf(snapshots)));
        expect(again.stopped).toContain(
          "todo-store: error: Purge committed, purged-id journal pending",
        );
        expect(readJournal(snapshots)).toEqual([created.target.id]);
        expect(marked()).toEqual([]);

        // A Restore of the unredacted pre-Purge copy comes back redacted.
        copyFileSync(backup.sqlite, pre.path);
        copyFileSync(backup.manifest, join(snapshots, `${pre.id}.json`));
        expect(marked()).toEqual([pre.path]);
        await again.http.call("POST", `/snapshots/${pre.id}/restore`, 200, {
          payload: { dry_run: false },
        });
        expect(marked()).toEqual([]);
        expect(
          JSON.stringify(await historyOf(again.http, created.target.id)),
        ).not.toContain(MARKER);
        await again.http.call("GET", at("work", created.target.id), 404);
        expect(readJournal(snapshots)).toEqual([created.target.id]);
      });
    });

    it("heals a journal that a Purge could not write before the next write, once the fault clears", async () => {
      await snapshotFixture(async ({ http, database, snapshots }) => {
        const { marked } = holders(snapshots, database);
        const created = await deletedTarget(http);
        mkdirSync(journalOf(snapshots));
        await purgeRequest(http, created, 200);
        expect(
          (
            await http.call("POST", at("work"), 500, {
              payload: { title: "refused" },
            })
          ).body,
        ).toMatchObject(storageFailure);
        // Still refused while the fault stays, and the Task was not created.
        await http.call("POST", at("work"), 500, {
          payload: { title: "refused again" },
        });
        rmdirSync(journalOf(snapshots));
        const next = await http.write("POST", at("work"), {
          title: "admitted",
        });
        expect(next.title).toBe("admitted");
        expect(readJournal(snapshots)).toEqual([created.target.id]);
        expect(marked()).toEqual([]);
        const titles = (
          (await http.call("GET", at("work"), 200)).body as {
            title: string;
          }[]
        ).map(({ title }) => title);
        expect(titles).toEqual(["admitted"]);
      });
    });

    it("leaves the journal byte for byte as it was when a Purge refuses after its pre-purge Snapshot", async () => {
      await snapshotFixture(async ({ http, snapshots }) => {
        const first = await deletedTarget(http, "first");
        await purgeRequest(http, first, 200);
        const before = readFileSync(journalOf(snapshots));
        const early = (
          await http.call("POST", "/snapshots", 200, {
            payload: { reason: "to be tampered with" },
          })
        ).body as Manifest;
        // A stored Snapshot that fails its checksum stops the Purge after
        // its pre-purge Snapshot was taken, before anything commits.
        const tampered = plant(snapshots, early, "tampered", undefined, {
          sha256: "0".repeat(64),
        });
        const second = await deletedTarget(http, "second");
        const folder = readdirSync(snapshots).sort();
        expect((await purgeRequest(http, second, 422)).body).toEqual(
          stoppedBy(tampered.id),
        );
        expect(readFileSync(journalOf(snapshots)).equals(before)).toBe(true);
        expect(readJournal(snapshots)).toEqual([first.target.id]);
        expect(readdirSync(snapshots).sort()).toEqual(folder);
        // Its History is whole: the Purge rolled back.
        expect(
          JSON.stringify(await historyOf(http, second.target.id)),
        ).toContain(MARKER);
      });
    });
  },
);

// The faults of the Snapshots folder that a Purge meets before it commits. The
// first group is the Owner's to repair, so it is a typed 422; the second is a
// storage fault and stays a 500. Candidate 15 answers the first group with exit
// 2 `invalid_snapshot` (packages/domain/src/store/snapshots.ts:145, 191, 208).
const stoppedBecause = (message: string, snapshot?: string) => ({
  _tag: "InvalidTask",
  exit_code: 2,
  exit_meaning: "validation or usage",
  message,
  code: "invalid_snapshot",
  details: snapshot === undefined ? {} : { snapshot_id: snapshot },
});

type Fixture = Parameters<Parameters<typeof snapshotFixture>[0]>[0];
type Planted = {
  /** Where the Snapshots are while the fault stands. */
  readonly folder: string;
  readonly repair: () => void;
  /** The 422 or 500 that the Purge answers. */
  readonly status: 422 | 500;
  readonly body: unknown;
};
type Fault = {
  readonly name: string;
  readonly plant: (at: { snapshots: string; early: Manifest }) => Planted;
};

/** The folder is a symlink, or a file, where a directory belongs. */
const folderFault = (kind: "symlink" | "file"): Fault => ({
  name: `the Snapshots folder is a ${kind}`,
  plant: ({ snapshots }) => {
    const real = `${snapshots}-real`;
    renameSync(snapshots, real);
    if (kind === "symlink") symlinkSync(real, snapshots);
    else writeFileSync(snapshots, "", { mode: 0o600 });
    return {
      folder: real,
      repair: () => {
        unlinkSync(snapshots);
        renameSync(real, snapshots);
      },
      status: 422,
      body: stoppedBecause("Snapshot directory must be a private directory"),
    };
  },
});

const manifestFault = (
  name: string,
  write: (path: string, early: Manifest, snapshots: string) => void,
  planted: (named: string) => Pick<Planted, "status" | "body">,
): Fault => ({
  name,
  plant: ({ snapshots, early }) => {
    const named = randomUUID();
    const path = join(snapshots, `${named}.json`);
    write(path, early, snapshots);
    return {
      folder: snapshots,
      repair: () => rmSync(path, { recursive: true }),
      ...planted(named),
    };
  },
});

const typedFaults: readonly Fault[] = [
  folderFault("symlink"),
  folderFault("file"),
  manifestFault(
    "a manifest is a directory",
    (path) => mkdirSync(path, { mode: 0o700 }),
    (named) => ({
      status: 422,
      body: stoppedBecause("Snapshot must be a regular file", named),
    }),
  ),
  manifestFault(
    "a manifest names another Snapshot than its file does",
    (path, early, snapshots) =>
      writeFileSync(path, readFileSync(join(snapshots, `${early.id}.json`)), {
        mode: 0o600,
      }),
    (named) => ({
      status: 422,
      body: stoppedBecause("Snapshot manifest ID does not match", named),
    }),
  ),
];

const storageFaults: readonly Fault[] = [
  // Restore answers 500 for a manifest that is not JSON, and so does candidate
  // 15 (exit 1 `runtime_error`): Purge stays as strict as they are.
  manifestFault(
    "a manifest is not JSON",
    (path) => writeFileSync(path, "not json {", { mode: 0o600 }),
    () => ({ status: 500, body: storageFailure }),
  ),
  {
    name: "a stored Snapshot has an SQLite sidecar",
    plant: ({ early }) => {
      const sidecar = `${early.path}-wal`;
      writeFileSync(sidecar, "", { mode: 0o600 });
      return {
        folder: join(early.path, ".."),
        repair: () => rmSync(sidecar),
        status: 500,
        body: storageFailure,
      };
    },
  },
];

const operations = (database: string) => {
  const db = sqlite(database);
  try {
    return db
      .query("SELECT count(*) AS rows, max(seq) AS last FROM op_log")
      .all();
  } finally {
    db.close(true);
  }
};

/**
 * Plants a fault in a Snapshots folder that already holds Snapshots and a
 * journal, purges a deleted Task, and shows that the refusal changed nothing:
 * not the folder, the journal's bytes, the Operation log or the Task's History.
 * Once the fault is repaired the same Purge goes through.
 */
async function stoppedByFault(
  { http, database, snapshots }: Fixture,
  fault: Fault,
) {
  const first = await deletedTarget(http, "first");
  await purgeRequest(http, first, 200);
  const early = (
    await http.call("POST", "/snapshots", 200, {
      payload: { reason: "to be left alone" },
    })
  ).body as Manifest;
  const planted = fault.plant({ snapshots, early });
  const second = await deletedTarget(http, "second");
  const unchanged = {
    folder: readdirSync(planted.folder).sort(),
    journal: readFileSync(journalOf(planted.folder)),
    operations: operations(database),
  };
  const response = await purgeRequest(http, second, planted.status);
  if (planted.status === 422) expect(response.body).toEqual(planted.body);
  else expect(response.body).toMatchObject(planted.body as object);
  expect(readdirSync(planted.folder).sort()).toEqual(unchanged.folder);
  expect(
    readFileSync(journalOf(planted.folder)).equals(unchanged.journal),
  ).toBe(true);
  expect(operations(database)).toEqual(unchanged.operations);
  // Its History is whole: the Purge rolled back.
  expect(JSON.stringify(await historyOf(http, second.target.id))).toContain(
    MARKER,
  );
  planted.repair();
  expect((await purgeRequest(http, second, 200)).body).toMatchObject({
    status: "deleted",
  });
  expect(readJournal(snapshots)).toEqual(
    [first.target.id, second.target.id].sort(),
  );
}

describe.skipIf(!binary)(
  "packaged Purge stopped by the Snapshots folder",
  { timeout: 30_000 },
  () => {
    it.each(typedFaults.map(({ name }, index) => [name, index] as const))(
      "answers a typed 422 invalid_snapshot and writes nothing when %s",
      async (_name, index) => {
        const fault = typedFaults[index];
        if (!fault) throw new Error("Unknown fault");
        await snapshotFixture((fixture) => stoppedByFault(fixture, fault));
      },
    );

    it.each(storageFaults.map(({ name }, index) => [name, index] as const))(
      "stays a 500 storage fault and writes nothing when %s",
      async (_name, index) => {
        const fault = storageFaults[index];
        if (!fault) throw new Error("Unknown fault");
        await snapshotFixture((fixture) => stoppedByFault(fixture, fault));
      },
    );
  },
);
