import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const at = (id: string) => `/profiles/source/tasks/${id}`;

function matches(path: string, marker: string) {
  if (!existsSync(path)) return 0;
  const bytes = readFileSync(path);
  let count = 0;
  for (
    let found = bytes.indexOf(marker);
    found !== -1;
    found = bytes.indexOf(marker, found + marker.length)
  )
    count += 1;
  return count;
}

// A missing or empty WAL has no header. Every restart increments the
// checkpoint sequence at byte 12 of a non-empty one.
function walState(path: string) {
  const bytes = existsSync(path) ? readFileSync(path) : Buffer.alloc(0);
  return {
    bytes: bytes.length,
    checkpoints: bytes.length >= 32 ? bytes.readUInt32BE(12) : null,
  };
}

describe.skipIf(!binary)("packaged Purge erasure of rewritten pages", () => {
  it("leaves no copy of a Task without Attachments in the database or WAL after a pre-Purge rewrite, Delete and Purge", async () => {
    const marker = `M63_SECURE_DELETE_${randomBytes(12).toString("hex")}`;
    const home = createScratchDirectory("m63-erasure-");
    const database = join(home.path, "todo.db");
    const wal = `${database}-wal`;
    const server = launchServer(binary, home.path, { TODO_DB: database });
    let stopped: { database: number; wal: number } | undefined;
    try {
      const ready = await server.ready;
      const http = caller(ready.port);
      const passphrase = randomBytes(24).toString("base64url");
      await provision(`${database}.sock`, {
        kind: "init",
        profile: "source",
        passphrase,
      });
      await http.login(passphrase);

      // The description spans overflow pages, so the rewrite frees whole pages.
      const task = await http.write("POST", "/profiles/source/tasks", {
        title: `${marker} title`,
        description: `${marker} body `.repeat(400),
      });
      expect(task.attachments ?? []).toEqual([]);
      const rewritten = await http.write("PATCH", at(task.id), {
        from_version: 1,
        changes: { title: "rewritten title", description: "rewritten body" },
      });
      expect(rewritten.version).toBe(2);
      const deleted = await http.write(
        "DELETE",
        `${at(task.id)}?from_version=2`,
      );
      expect(deleted.version).toBe(3);

      // Positive control: the committed WAL still carries the older versions.
      const before = walState(wal);
      const control = {
        wal: matches(wal, marker),
        database: matches(database, marker),
      };
      expect(before.bytes).toBeGreaterThan(0);
      expect(control.wal).toBeGreaterThan(0);

      const purged = await http.call("POST", `${at(task.id)}/purge`, 200, {
        payload: { from_version: 3 },
      });
      expect(purged.body).toMatchObject({ status: "deleted" });

      // The reply follows the post-commit cleanup; the server is still open.
      const after = walState(wal);
      const remaining = {
        wal: matches(wal, marker),
        database: matches(database, marker),
      };
      const evidence = process.env.TODO_PURGE_ERASURE_EVIDENCE;
      if (evidence)
        appendFileSync(
          evidence,
          `${JSON.stringify({ before, control, after, remaining })}\n`,
        );
      expect(remaining).toEqual({ wal: 0, database: 0 });
      // TRUNCATE restarted the log although the Task had no Attachment.
      expect(after.bytes).toBeLessThan(before.bytes);
      expect(
        after.bytes === 0 ||
          (after.checkpoints ?? 0) > (before.checkpoints ?? 0),
      ).toBe(true);
    } finally {
      try {
        await server.stop();
        stopped = {
          database: matches(database, marker),
          wal: matches(wal, marker),
        };
      } finally {
        home.remove();
      }
    }
    expect(stopped).toEqual({ database: 0, wal: 0 });
  }, 20_000);
});
