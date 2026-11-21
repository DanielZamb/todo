import { Database } from "bun:sqlite";
import { checkSidecars, ensurePrivateFile } from "./paths.ts";
import { requirePragma } from "./pragmas.ts";

export function isSqliteBusy(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    /^SQLITE_BUSY(?:_|$)/.test(error.code)
  );
}

export function claimDatabase(path: string) {
  const guardPath = `${path}.owner`;
  const check = ensurePrivateFile(guardPath);
  checkSidecars(guardPath);
  const guard = new Database(guardPath, { readwrite: true, strict: true });
  try {
    guard.exec("PRAGMA busy_timeout = 0");
    requirePragma(guard, "journal_mode", "delete");
    guard.exec("BEGIN EXCLUSIVE");
    check();
  } catch (error) {
    guard.close(true);
    if (isSqliteBusy(error)) {
      throw new Error("Another Todo server owns this database", {
        cause: error,
      });
    }
    throw error;
  }
  return { check, close: () => guard.close(true) };
}
