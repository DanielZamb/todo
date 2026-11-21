import { Database } from "bun:sqlite";
import {
  addEdgeWithStaleVersion,
  created,
  createV4,
  getHistory,
  insertEvent,
  keys,
  path,
  raw,
  sampleTask,
  seedTask,
  useStore,
} from "./point-read-data.ts";

export async function refusalScenario() {
  createV4();
  raw((db) => {
    for (const task of [sampleTask("A"), sampleTask("B")]) {
      seedTask(db, task);
      insertEvent(db, created(task));
    }
  });
  await useStore(() => null);
  raw((db) =>
    db.exec(`
    CREATE TRIGGER fail_second_history_key BEFORE INSERT ON task_history
    WHEN new.task_id = 'B'
      AND EXISTS (SELECT 1 FROM task_history WHERE seq = new.seq AND task_id = 'A')
    BEGIN SELECT RAISE(ABORT, 'second History key failed'); END;
  `),
  );
  const failed = await useStore(async (store) => {
    const result = await addEdgeWithStaleVersion(store);
    return result.kind === "Failed"
      ? { ...result, cause: String(result.cause) }
      : result;
  });
  const afterFailure = raw(keys);
  const failedEvent = raw((db) =>
    db.query("SELECT seq FROM op_log ORDER BY seq").all(),
  );
  raw((db) => db.exec("DROP TRIGGER fail_second_history_key"));
  const accepted = await useStore(async (store) => ({
    result: await addEdgeWithStaleVersion(store),
    history: getHistory(store, ["A", "B"]),
  }));
  return {
    failed,
    afterFailure,
    failedEvent,
    accepted,
    afterSuccess: raw(keys),
  };
}

export async function pressureScenario() {
  createV4();
  raw((db) => {
    for (const task of [sampleTask("A"), sampleTask("B")]) {
      seedTask(db, task);
      insertEvent(db, created(task));
    }
  });
  await useStore(() => null);
  let pressure = false;
  const result = await useStore(
    async (store) => {
      store.checkpoint("TRUNCATE");
      const holding = new Database(path, { readonly: true });
      try {
        holding.exec("BEGIN");
        holding.query("SELECT seq FROM op_log").all();
        const result = await addEdgeWithStaleVersion(store);
        return result.kind === "Failed"
          ? { ...result, cause: String(result.cause) }
          : result;
      } finally {
        holding.close();
      }
    },
    (sample) => {
      if (
        sample.operation === "write" &&
        sample.stage === "wal.rollback" &&
        !pressure
      ) {
        raw((db) =>
          db.run(
            "UPDATE profiles SET name = 'Work pressure' WHERE id = 'work'",
          ),
        );
        pressure = true;
      }
    },
    1,
  );
  return {
    result,
    pressure,
    log: raw((db) => db.query("SELECT seq FROM op_log ORDER BY seq").all()),
    keys: raw(keys),
  };
}
