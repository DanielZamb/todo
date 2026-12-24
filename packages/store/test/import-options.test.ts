import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { type ImportRequest, ProfileId } from "@todo/domain";
import { Effect } from "effect";
import { vi } from "vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import {
  createAuthority,
  initializeOwnerAndProfile,
  openStore,
} from "../src/index.ts";
import { readDependencies } from "../src/projection/dependencies.ts";
import { readProfileTasks } from "../src/projection/tasks.ts";

vi.mock("../src/sqlite/engine.ts", () => ({
  engineSidecarName: "libtodo-sqlite3.dylib",
  loadPackagedEngine: () => ({ version: "3.54.1", sourceId: "test" }),
}));
vi.mock("../src/sqlite/snapshot.ts", async () => ({
  copyStagedSnapshot: (await import("./fixtures/lease-free-snapshot.ts"))
    .copyStagedSnapshotLeaseFree,
}));

const profile = ProfileId.make("work");
const passphrase = "import options passphrase";

async function withImports(
  use: (imports: {
    send: (input: ImportRequest) => Promise<Report>;
    status: (external_id: string) => string | undefined;
    blockers: (external_id: string) => readonly string[];
    project: (external_id: string) => string;
    snapshots: () => readonly {
      readonly id: string;
      readonly reason: string;
    }[];
  }) => Promise<void>,
) {
  const scratch = createScratchDirectory("import-options-");
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.flatMap(
          openStore({
            path: join(scratch.path, "todo.db"),
            walByteLimit: 8 * 1024 * 1024,
          }),
          (store) =>
            Effect.promise(async () => {
              await initializeOwnerAndProfile(store, { profile, passphrase });
              const authority = createAuthority(store);
              const session = await authority.signIn(passphrase);
              if (session.kind !== "issued")
                throw new Error("Expected a Session");
              const { credential } = session.issued;
              const tasks = () =>
                store.readCut((lease) => readProfileTasks(lease, profile))
                  .value;
              const named = (external_id: string) =>
                tasks().find((task) => task.external_id === external_id);
              await use({
                send: async (input) => {
                  const report = await authority.appendImport(
                    { profile, credential },
                    input,
                  );
                  if (report.kind !== "import")
                    throw new Error(`Import was ${report.kind}`);
                  return report;
                },
                status: (id) => named(id)?.status,
                blockers: (id) => {
                  const edges = store.readCut((lease) =>
                    readDependencies(lease, profile),
                  ).value;
                  return edges
                    .filter(
                      ({ dependent_id }) => dependent_id === named(id)?.id,
                    )
                    .map(
                      ({ blocker_id }) =>
                        tasks().find((task) => task.id === blocker_id)
                          ?.external_id ?? "",
                    )
                    .sort();
                },
                project: (id) => {
                  const found = named(id)?.project_id;
                  if (!found) throw new Error(`${id} has no Project`);
                  return found;
                },
                snapshots: () => {
                  const listed = authority.listSnapshots(credential);
                  if (listed.kind !== "listed")
                    throw new Error("Expected a list");
                  return listed.snapshots;
                },
              });
            }),
        ),
      ),
    );
  } finally {
    scratch.remove();
  }
}
type Report = Extract<
  Awaited<ReturnType<ReturnType<typeof createAuthority>["appendImport"]>>,
  { kind: "import" }
>;

const items = [
  { external_id: "plan-1", title: "Plan 1", project_name: "Launch" },
  { external_id: "plan-2", title: "Plan 2", project_name: "Launch" },
  { external_id: "Plan-3", title: "Other case", project_name: "Launch" },
  { external_id: "crm-1", title: "Lead", project_name: "Sales" },
  { external_id: "plan-9", title: "Moved", project_name: "Sales" },
];
const cancelled = (report: Report) =>
  report.items
    .filter(({ changed_fields }) => changed_fields.includes("status"))
    .map(({ external_id }) => external_id)
    .sort();

it(
  "names the Owner Snapshot an apply took first, and none for a dry run or an empty file",
  () =>
    withImports(async ({ send, snapshots }) => {
      const preview = await send({ items, dry_run: true });
      expect(preview.snapshot_id).toBeUndefined();
      expect((await send({ items: [] })).snapshot_id).toBeUndefined();
      expect(snapshots()).toEqual([]);

      const applied = await send({ items, file_name: "plan.json" });
      const [taken] = snapshots();
      expect(taken).toMatchObject({
        id: applied.snapshot_id,
        reason: "before import plan.json",
      });
      const again = await send({ items: [items[0] as never] });
      expect(again.snapshot_id).not.toBe(applied.snapshot_id);
      expect(snapshots().map(({ id }) => id)).toContain(again.snapshot_id);
    }),
  30_000,
);

it(
  "cancels only the absent Tasks in the scope: a prefix, a Project, or both",
  () =>
    withImports(async ({ send, status, project }) => {
      await send({ items });
      const missing = (scope: ImportRequest["close_missing_scope"]) =>
        ({
          items: [items[0] as never],
          close_missing: true,
          ...(scope && { close_missing_scope: scope }),
        }) satisfies ImportRequest;
      const launch = { project_id: project("plan-1") as never };
      const preview = async (scope?: ImportRequest["close_missing_scope"]) =>
        cancelled(await send({ ...missing(scope), dry_run: true }));

      expect(await preview()).toEqual(["Plan-3", "crm-1", "plan-2", "plan-9"]);
      expect(await preview({ external_id_prefix: "plan-" })).toEqual([
        "plan-2",
        "plan-9",
      ]);
      expect(await preview(launch)).toEqual(["Plan-3", "plan-2"]);
      expect(await preview({ ...launch, external_id_prefix: "plan-" })).toEqual(
        ["plan-2"],
      );
      expect(await preview({ project_id: "gone" as never })).toEqual([]);

      await send(missing({ ...launch, external_id_prefix: "plan-" }));
      expect(
        ["plan-1", "plan-2", "Plan-3", "crm-1", "plan-9"].map(status),
      ).toEqual(["open", "cancelled", "open", "open", "open"]);
    }),
  30_000,
);

it(
  "does not cancel a previewed candidate that is outside the scope, and takes no Snapshot when the scope is empty",
  () =>
    withImports(async ({ send, status, snapshots }) => {
      const first = await send({ items });
      const candidates = first.items.map(({ external_id, task_id }) => ({
        external_id,
        task_id: task_id as never,
        from_version: 1 as never,
      }));
      await send({
        items: [],
        close_missing: true,
        close_missing_candidates: candidates,
        close_missing_scope: { external_id_prefix: "crm-" },
      });
      expect(["plan-1", "crm-1"].map(status)).toEqual(["open", "cancelled"]);
      const before = snapshots().length;
      const none = await send({
        items: [],
        close_missing: true,
        close_missing_scope: { external_id_prefix: "nothing-" },
      });
      expect(none.items).toEqual([]);
      expect(none.snapshot_id).toBeUndefined();
      expect(snapshots()).toHaveLength(before);
    }),
  30_000,
);

it(
  "adds Dependencies and removes none in add mode, and still replaces them by default",
  () =>
    withImports(async ({ send, blockers }) => {
      const row = (depends_on: string[]) =>
        ({ external_id: "crm-1", depends_on }) as never;
      await send({
        items: items.slice(0, 4),
      });
      await send({ items: [row(["plan-1"])] });
      expect(blockers("crm-1")).toEqual(["plan-1"]);

      const preview = await send({
        items: [row(["plan-2"])],
        depends_on_mode: "add",
        dry_run: true,
      });
      expect(preview.items[0]?.changed_fields).toEqual(["depends_on"]);
      await send({ items: [row(["plan-2"])], depends_on_mode: "add" });
      expect(blockers("crm-1")).toEqual(["plan-1", "plan-2"]);

      const same = await send({ items: [row([])], depends_on_mode: "add" });
      expect(same.items[0]?.outcome).toBe("unchanged");
      expect(blockers("crm-1")).toEqual(["plan-1", "plan-2"]);

      await send({ items: [row(["plan-2"])] });
      expect(blockers("crm-1")).toEqual(["plan-2"]);
    }),
  30_000,
);

it(
  "refuses a cycle that a kept Dependency closes in add mode",
  () =>
    withImports(async ({ send, blockers }) => {
      await send({ items: items.slice(0, 3) });
      const link = (external_id: string, blocker: string) => ({
        items: [{ external_id, depends_on: [blocker] }] as never,
        depends_on_mode: "add" as const,
      });
      await send(link("plan-1", "plan-2"));
      const cycle = await send(link("plan-2", "plan-1"));
      expect(cycle.items[0]).toMatchObject({
        outcome: "rejected",
        error: { code: "dependency_cycle" },
      });
      expect(blockers("plan-2")).toEqual([]);
    }),
  30_000,
);
