import { chmodSync, lstatSync, renameSync, unlinkSync } from "node:fs";
import { openMaintenance } from "../../src/sqlite/connections.ts";
import { privateFile, privatePath } from "../../src/sqlite/paths.ts";

/**
 * Lease-free Vitest double for `copyStagedSnapshot` under Bun's embedded
 * SQLite 3.51.0 (which rejects `VACUUM INTO` onto a pre-created 0-byte file,
 * unlike the vendored SQLite 3.54.1 engine loaded by packaged binaries).
 */
export function copyStagedSnapshotLeaseFree(
  source: string,
  destination: string,
) {
  const path = privatePath(destination);
  if (lstatSync(path, { throwIfNoEntry: false })) {
    throw new Error(`Snapshot destination already exists: ${path}`);
  }
  const vac = `${path}.vac`;
  try {
    const db = openMaintenance(source);
    try {
      const vacuum = db.prepare("VACUUM main INTO ?");
      try {
        vacuum.run(vac);
      } finally {
        vacuum.finalize();
      }
    } finally {
      db.close(true);
    }
    chmodSync(vac, 0o600);
    renameSync(vac, path);
    if (!privateFile(path)?.size) {
      throw new Error("SQLite produced an empty Snapshot");
    }
  } catch (error) {
    for (const target of [vac, path]) {
      try {
        unlinkSync(target);
      } catch {
        /* best-effort cleanup */
      }
    }
    throw error;
  }
}
