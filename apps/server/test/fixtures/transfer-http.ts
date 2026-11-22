import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { expect } from "@effect/vitest";
import { OpLogEntry } from "@todo/domain/history";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../../scripts/scratch-directory.ts";
import { provision } from "./discover-http.ts";
import { caller } from "./packaged-http.ts";
import { launchServer } from "./packaged-process.ts";

export const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
export const at = (profile: string, id?: string) =>
  `/profiles/${profile}/tasks${id === undefined ? "" : `/${id}`}`;
export const historyRows = Schema.decodeUnknownSync(Schema.Array(OpLogEntry));

/** Two Profiles, `source` and `destination`, on one packaged server and a scratch home. */
export async function transferFixture(
  binary: string,
  run: (fixture: {
    http: ReturnType<typeof caller>;
    home: string;
    database: string;
  }) => Promise<void>,
) {
  const home = createScratchDirectory("m63-rules-");
  const database = join(home.path, "todo.db");
  const server = launchServer(binary, home.path, { TODO_DB: database });
  try {
    const ready = await server.ready;
    expect(ready.engine.version).toBe("3.54.1");
    const http = caller(ready.port);
    const passphrase = randomBytes(24).toString("base64url");
    await provision(`${database}.sock`, {
      kind: "init",
      profile: "source",
      passphrase,
    });
    await provision(`${database}.sock`, {
      kind: "init",
      profile: "destination",
    });
    await http.login(passphrase);
    await run({ http, home: home.path, database });
  } finally {
    try {
      await server.stop();
    } finally {
      home.remove();
    }
  }
}
