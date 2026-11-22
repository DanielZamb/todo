import {
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  binary,
  type Http,
  type Manifest,
  snapshotFixture,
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
        expect(existsSync(join(snapshots, "purged.json"))).toBe(false);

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
  },
);
