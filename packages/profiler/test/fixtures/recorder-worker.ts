import { Database } from "bun:sqlite";
import { parentPort, workerData } from "node:worker_threads";
import { runRecorderWorker } from "../../src/recorder/index.ts";

if (!runRecorderWorker() && parentPort) {
  const port = parentPort;
  const db = new Database(workerData.path, { readwrite: true });
  if (workerData.kind === "foreign-catalog") {
    db.exec(
      "PRAGMA wal_autocheckpoint=0; CREATE TABLE foreign_table(hidden TEXT)",
    );
  } else {
    db.exec("BEGIN IMMEDIATE");
  }
  port.once("message", () => {
    if (db.inTransaction) db.exec("ROLLBACK");
    db.close();
    port.close();
  });
  port.postMessage("held");
}
