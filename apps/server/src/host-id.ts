import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, readFileSync } from "node:fs";
import { HostId } from "@todo/contract";
import { Schema } from "effect";
import { openSidecar, writeSidecar } from "./sidecar.ts";

const isHostId = Schema.is(HostId);

function stored(path: string) {
  let fd: number | null;
  try {
    fd = openSidecar(path);
  } catch {
    // Such as a link, which is replaced and not followed.
    return null;
  }
  if (fd === null) return null;
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 128) return null;
    const id = readFileSync(fd, "utf8").trim();
    return isHostId(id) ? id : null;
  } finally {
    closeSync(fd);
  }
}

/**
 * The random name that `/health` gives this database, the same for as long as its file is there. It is public. A file
 * that holds no name is replaced: a client that used the old one waits until HTTPS tells it the new one.
 */
export function loadHostId(database: string) {
  const path = `${database}.host-id`;
  const found = stored(path);
  if (found !== null) return found;
  const id = randomUUID();
  writeSidecar(path, `${id}\n`);
  return id;
}
