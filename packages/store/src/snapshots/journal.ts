import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TaskId } from "@todo/domain";
import { Schema } from "effect";
import { privateFile } from "../sqlite/paths.ts";
import { writeJson } from "./files.ts";

const decodeIds = Schema.decodeUnknownSync(Schema.Array(TaskId));

export const journalPath = (directory: string) =>
  join(directory, "purged.json");

/**
 * The ids of every Task Purged here, beside the replaceable database and
 * holding no content. A Restore keeps it, so an old copy of a Task cannot
 * come back with its text.
 */
export function readJournal(directory: string) {
  const path = journalPath(directory);
  return privateFile(path) === undefined
    ? []
    : decodeIds(JSON.parse(readFileSync(path, "utf8")));
}

export function writeJournal(directory: string, ids: readonly TaskId[]) {
  writeJson(journalPath(directory), [...ids].sort());
}
