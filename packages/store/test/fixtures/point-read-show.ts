import { ProfileId, showTask } from "@todo/domain";
import { decodeSpanSample } from "@todo/profiler";
import {
  readTaskHistory,
  readTaskShow,
  type StorageObservation,
  type Store,
} from "@todo/store";
import {
  createV4,
  edge,
  failure,
  home,
  insertEvent,
  instant,
  raw,
  sampleTask,
  seedTask,
  taskId,
  useStore,
  work,
} from "./point-read-data.ts";

function span(sample: StorageObservation) {
  if (
    sample.stage !== "database" &&
    sample.stage !== "task_materialization" &&
    sample.stage !== "history_decode"
  )
    return [];
  const { engine: _engine, operation: _operation, ...work } = sample;
  return [
    {
      stage: work.stage,
      operation: work.metadata.operation,
      statement: work.metadata.statement,
      outcome: work.outcome,
      valid: decodeSpanSample(work)._tag === "Some",
    },
  ];
}

export async function showScenario() {
  createV4();
  raw((db) => {
    for (const task of [
      sampleTask("A", { energy: 1 }),
      sampleTask("A-long"),
      sampleTask("B", { energy: 2 }),
      sampleTask("C"),
      sampleTask("D", { energy: 5 }),
      sampleTask("I"),
      sampleTask("J", { energy: 4, status: "done", completed_at: instant }),
      sampleTask("L"),
      sampleTask("K", { energy: 3, status: "done", completed_at: instant }),
      sampleTask("X"),
      sampleTask("Z"),
      sampleTask("deleted", { deleted_at: instant }),
      sampleTask("home", { profile_id: home }),
      sampleTask("bogus"),
    ])
      seedTask(db, task);
    for (const link of [
      edge("A", "B"),
      edge("A", "C"),
      edge("B", "D"),
      edge("C", "D"),
      edge("A", "K"),
      edge("K", "X"),
      edge("Z", "A"),
      edge("L", "J"),
    ]) {
      db.run("INSERT INTO task_dependencies VALUES (?, ?, ?)", [
        link.profile_id,
        link.dependent_id,
        link.blocker_id,
      ]);
    }
    db.run(
      "UPDATE tasks SET payload = json_remove(payload, '$.title') WHERE id IN ('bogus', 'X')",
    );
    insertEvent(db, {
      kind: "TaskCreated",
      entity_version: 1,
      task: { id: "bogus" },
      occurred_at: instant,
    });
  });
  const outer: StorageObservation[] = [];
  const nested: StorageObservation[] = [];
  const defaultTrace: StorageObservation[] = [];
  return useStore(
    (store) => {
      const query = (
        lease: Parameters<Parameters<Store["readCut"]>[0]>[0],
        id: string,
        profile = work,
      ) => showTask(taskId(id), (id) => readTaskShow(lease, profile, id));
      const defaultResult = store.readCut((lease) =>
        query(lease, "home", home),
      );
      let nestedDenial: string | undefined;
      let nestedObserverResult: unknown;
      let nestedObserverCalls = 0;
      const data = store.readCut(
        (lease) => {
          nestedDenial = failure(() =>
            store.readCut(
              () => null,
              (sample) => nested.push(sample),
            ),
          );
          return {
            diamond: query(lease, "A"),
            closed: query(lease, "J"),
            isolated: query(lease, "I"),
            prefix: query(lease, "A-l"),
            wrongCase: query(lease, "a"),
            wrongScope: query(lease, "home"),
            deleted: query(lease, "deleted"),
            absent: query(lease, "A", ProfileId.make("absent")),
            history: readTaskHistory(lease, work, taskId("unknown")),
          };
        },
        (sample) => {
          outer.push(sample);
          if (
            sample.stage === "task_materialization" &&
            nestedObserverResult === undefined
          ) {
            nestedObserverResult = store.readCut(
              (lease) => query(lease, "home", home),
              () => {
                nestedObserverCalls++;
                throw new Error("Reentrant observer invoked");
              },
            ).value;
            throw new Error("Observer exception");
          }
        },
      );
      const failed: StorageObservation[] = [];
      const errors = [
        failure(() =>
          store.readCut(
            (lease) => query(lease, "bogus"),
            (sample) => failed.push(sample),
          ),
        ),
        failure(() =>
          store.readCut(
            (lease) => readTaskHistory(lease, work, taskId("bogus")),
            (sample) => failed.push(sample),
          ),
        ),
      ];
      return {
        data,
        defaultResult,
        nestedDenial,
        nestedObserverResult,
        nestedObserverCalls,
        errors,
        outer: outer.flatMap(span),
        nested: nested.map(({ outcome, stage }) => ({ outcome, stage })),
        defaultTrace: defaultTrace.flatMap(span),
        failed: failed.flatMap(span),
      };
    },
    (sample) => defaultTrace.push(sample),
  );
}
