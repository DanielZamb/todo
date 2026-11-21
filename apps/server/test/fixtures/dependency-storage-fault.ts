import { loadPackagedEngine } from "@todo/store";
import { controlDatabase } from "./authority-provisioning.ts";

const path = process.argv[2];
if (!path) throw new Error("Expected a scratch database path");
loadPackagedEngine();
controlDatabase(path, (db) =>
  db.exec(`
    CREATE TRIGGER scratch_fail_dependency BEFORE INSERT ON task_dependencies
    BEGIN SELECT RAISE(ABORT, 'controlled Dependency write failure'); END
  `),
);
