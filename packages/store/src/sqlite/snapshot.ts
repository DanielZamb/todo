import { unlinkSync } from "node:fs";
import { openMaintenance } from "./connections.ts";
import { createPrivateFile, privateFile, privatePath } from "./paths.ts";

export function copyStagedSnapshot(source: string, destination: string) {
  const path = privatePath(destination);
  createPrivateFile(path);
  try {
    const db = openMaintenance(source);
    try {
      const vacuum = db.prepare("VACUUM main INTO ?");
      try {
        vacuum.run(path);
      } finally {
        vacuum.finalize();
      }
    } finally {
      db.close(true);
    }
    if (!privateFile(path)?.size)
      throw new Error("SQLite produced an empty Snapshot");
  } catch (error) {
    try {
      unlinkSync(path);
    } catch (cleanup) {
      throw new AggregateError(
        [error, cleanup],
        "Snapshot copy and cleanup failed",
        { cause: error },
      );
    }
    throw error;
  }
}
