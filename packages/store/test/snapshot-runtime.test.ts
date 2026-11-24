import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_SNAPSHOT_TEST_BINARY;
const isolation = process.env.TODO_SNAPSHOT_TEST_ISOLATION;
const v8 = process.env.TODO_SNAPSHOT_V8_DATABASE;
const v8Task = process.env.TODO_SNAPSHOT_V8_TASK;
const secret = "M64_V8_PRIVATE_MARKER";

// The fixture is compiled beside the Engine sidecar and run under the section 5 profile.
function run(directory: string, mode: string, ...extra: string[]) {
  if (!binary || !isolation)
    throw new Error("Set the Snapshot fixture and profile");
  const result = spawnSync(
    "/usr/bin/sandbox-exec",
    ["-f", isolation, binary, mode, directory, ...extra],
    { cwd: directory, encoding: "utf8", timeout: 60_000 },
  );
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout.trim().split("\n").at(-1) ?? "{}");
}

describe.skipIf(!binary || !isolation)("packaged Snapshot Store", () => {
  it("empties the WAL before the replacement and truncates it again after COMMIT", () => {
    const scratch = createScratchDirectory("m64-store-");
    try {
      const result = run(scratch.path, "wal-order");
      expect(result.writes).toEqual([
        "wal.queue",
        "wal.checkpoint:TRUNCATE:ok:0",
        "wal.begin",
        "wal.body",
        "wal.commit",
        "wal.checkpoint:TRUNCATE:ok:0",
      ]);
      expect(result.walAfter).toBe(0);
    } finally {
      scratch.remove();
    }
  });

  it("restores a Snapshot larger than the WAL byte limit and admits the next write", () => {
    const scratch = createScratchDirectory("m64-store-");
    try {
      const result = run(scratch.path, "wal-large");
      expect(result.snapshotBytes).toBeGreaterThan(result.limit);
      expect(result.peak).toBeGreaterThan(result.limit);
      expect(result.walAfter).toBe(0);
      expect(result.quick).toEqual([["ok"]]);
      expect(result.counts).toEqual([
        { profile: "work", name: "work", before: 340, after: 300 },
      ]);
      expect(result.nextWrite).toBe("Committed");
      process.stdout.write(
        `snapshot-wal-peak ${JSON.stringify({ limit: result.limit, snapshotBytes: result.snapshotBytes, peak: result.peak })}\n`,
      );
    } finally {
      scratch.remove();
    }
  });

  it("carries a pending erasure for a Purged id across a Restore and drops one for any other id", () => {
    const scratch = createScratchDirectory("m64-store-");
    try {
      const result = run(scratch.path, "cleanup");
      expect(result).toMatchObject({
        purged: [{ id: "purged-task" }],
        queue: [],
        purgedDirectory: false,
        strayDirectory: true,
        journal: ["purged-task"],
      });
    } finally {
      scratch.remove();
    }
  });
});

const notDurable =
  "The Purged-id journal is not durable; writes are refused until it is";
// A failure then names the fixture's actual output, which the report keeps.
const observed = (result: unknown) => expect(result, JSON.stringify(result));

// P1 7fd79a4f: the Purged-id journal is written at Purge as well as at Restore.
describe.skipIf(!binary || !isolation)("packaged Purged-id journal", () => {
  function inScratch<A>(body: (directory: string) => A) {
    const scratch = createScratchDirectory("p1-journal-");
    try {
      return body(scratch.path);
    } finally {
      scratch.remove();
    }
  }

  it("writes the journal after each Purge: sorted, private and atomic", () => {
    inScratch((directory) => {
      observed(run(directory, "purge-journal")).toMatchObject({
        results: { "gone-b": "purged", "gone-a": "purged" },
        journals: { "gone-b": ["gone-b"], "gone-a": ["gone-a", "gone-b"] },
        mode: 0o600,
        temporaries: [],
        purged: [{ id: "gone-a" }, { id: "gone-b" }],
        leaks: [],
      });
    });
  });

  it("redacts a Purged Task's History when an older database and WAL are swapped in, with no Restore", () => {
    inScratch((directory) => {
      observed(run(directory, "swap-in")).toMatchObject({
        olderHoldsMarker: true,
        journal: ["gone"],
        leaks: [],
        reopened: {
          purgedAfterOpen: [{ id: "gone" }],
          mentions: [{ n: 0 }],
          redactions: [{ n: 2 }],
          leaks: [],
        },
      });
    });
  });

  it("answers a Purge whose journal write failed with success, and heals the journal before the next write's body", () => {
    inScratch((directory) => {
      const result = run(directory, "purge-fault");
      observed(result).toMatchObject({
        kind: "purged",
        attachmentFolder: false,
        blocked: { kind: "Failed", cause: notDurable },
        rawBlocked: notDurable,
        readsStillWork: "read",
        stillFaulted: true,
        blockedTask: [],
        rolledBack: "rolled back by the fixture",
        healedBeforeItsBody: ["gone"],
        // The accessor tells Diagnostics: false, then true from the failed journal
        // write through the refused writes, then false once the next write healed it.
        pending: {
          before: false,
          afterPurge: true,
          whileRefused: true,
          afterHeal: false,
        },
        next: "Committed",
        journal: ["gone"],
        purged: [{ id: "gone" }],
        leaks: [],
      });
      expect(result.log).toEqual([
        expect.stringMatching(
          /^todo-store: error: Purge committed, purged-id journal pending \(the journal write failed: .+\); it is rewritten before the next write and at the next open\n$/u,
        ),
      ]);
    });
  });

  it("heals the journal at open when a Purge committed and its journal write never happened", () => {
    inScratch((directory) => {
      observed(run(directory, "crash-reopen")).toMatchObject({
        kind: "purged",
        log: 1,
        pendingAtClose: true,
        faulted: true,
        reopened: {
          journal: ["gone"],
          pending: false,
          purged: [{ id: "gone" }],
          leaks: [],
        },
      });
    });
  });

  it("leaves the journal byte for byte as it was when a Purge refuses after its pre-purge Snapshot", () => {
    inScratch((directory) => {
      const result = run(directory, "rollback");
      // The refusal names the stored Snapshot, as its own field and in c15's text.
      expect(result.refusal, JSON.stringify(result)).toEqual({
        kind: "snapshot_refused",
        code: "invalid_snapshot",
        snapshot_id: result.corrupt,
        message: `Snapshot ${result.corrupt} checksum mismatch; Purge stopped`,
      });
      observed(result).toMatchObject({
        unchanged: true,
        journal: ["gone-a"],
        purged: [{ id: "gone-a" }],
        second: [{ id: "gone-b", deleted: 1 }],
        folderUnchanged: true,
      });
    });
  });

  // The Owner can repair the folder or a manifest, so these are refusals that
  // name the Snapshot when there is one (candidate 15: exit 2 invalid_snapshot).
  it.each([
    [
      "the folder is a symlink",
      "symlink",
      "Snapshot directory must be a private directory",
      false,
    ],
    [
      "the folder is a file",
      "file",
      "Snapshot directory must be a private directory",
      false,
    ],
    [
      "a manifest is a directory",
      "directory-manifest",
      "Snapshot must be a regular file",
      true,
    ],
    [
      "a manifest names another Snapshot than its file does",
      "mismatch",
      "Snapshot manifest ID does not match",
      true,
    ],
  ])(
    "refuses a Purge, naming only the Snapshot there is, and changes nothing when %s",
    (_name, fault, text, names) => {
      inScratch((directory) => {
        const result = run(directory, "refuse", fault);
        expect(result.refusal, JSON.stringify(result)).toStrictEqual({
          kind: "snapshot_refused",
          code: "invalid_snapshot",
          message: text,
          ...(names ? { snapshot_id: result.named } : {}),
        });
        observed(result).toMatchObject({
          journalUnchanged: true,
          folderUnchanged: true,
          operationsUnchanged: true,
          purged: [{ id: "gone-a" }],
          second: [{ id: "gone-b", deleted: 1 }],
        });
      });
    },
  );

  // A manifest that is not JSON and a sidecar are storage faults: the Purge
  // throws, as Restore and candidate 15 do for the same input.
  it.each([
    ["a manifest is not JSON", "garbage", undefined],
    [
      "a stored Snapshot has an SQLite sidecar",
      "sidecar",
      "Snapshot has unexpected SQLite sidecars",
    ],
  ])(
    "throws on a Purge, as a storage fault, and changes nothing when %s",
    (_name, fault, text) => {
      inScratch((directory) => {
        const result = run(directory, "refuse", fault);
        expect(typeof result.refusal, JSON.stringify(result)).toBe("string");
        if (text !== undefined) expect(result.refusal).toBe(text);
        observed(result).toMatchObject({
          journalUnchanged: true,
          folderUnchanged: true,
          operationsUnchanged: true,
          purged: [{ id: "gone-a" }],
          second: [{ id: "gone-b", deleted: 1 }],
        });
      });
    },
  );

  it.each([
    ["zero", "yes"],
    ["torn", "yes"],
    ["object", "yes"],
    ["null", "yes"],
  ])(
    "rewrites a %s-damaged journal from the Purged Tasks at open, and never reads it as an empty list",
    (variant, purges) => {
      inScratch((directory) => {
        observed(run(directory, "damaged", variant, purges)).toMatchObject({
          reopened: {
            journal: ["gone"],
            bytes: true,
            purged: [{ id: "gone" }],
          },
        });
      });
    },
  );

  it("rewrites a damaged journal as an empty list when nothing is Purged", () => {
    inScratch((directory) => {
      observed(run(directory, "damaged", "zero", "no")).toMatchObject({
        reopened: { journal: [], bytes: true, purged: [] },
      });
    });
  });

  it("makes the one read at open that it made before, when there is no journal, no migration and nothing Purged", () => {
    inScratch((directory) => {
      observed(run(directory, "open-reads")).toMatchObject({
        reads: ["wal.queue", "wal.begin", "wal.body", "wal.commit"],
        writes: [],
        snapshotsFolder: false,
        journal: false,
      });
    });
  });
});

// P2 8b18243a: a killed process leaves staged JSON files in the snapshots folder.
// The volume is case insensitive: UP is only ever planted in capitals.
const [U5, U6, U7, UP] = [
  "abcdef01-2345-4678-89ab-cdef01234567",
  "fedcba98-7654-4321-8abc-def012345678",
  "0123abcd-ef01-4234-9567-89abcdef0123",
  "deadbeef-dead-4bee-8fed-deadbeefdead",
] as const;
const staged = {
  journal: `purged.json.${U5}.tmp`,
  manifest: `${U6}.json.${U5}.tmp`,
  staged: `${U7}.json.tmp`,
} as const;
// P3 128d243b: every staged Snapshot copy, with the files SQLite keeps beside it.
const stagedCopies = [`${U5}.sqlite.tmp`, `.restore-${U6}.sqlite`]
  .flatMap((name) =>
    ["", "-wal", "-shm", "-journal"].map((suffix) => `${name}${suffix}`),
  )
  .sort();
const warning = (name: string, code: string) =>
  `todo-store: warning: could not remove stray ${name} from the snapshots folder (${code}); it stays and the next open tries again\n`;

describe.skipIf(!binary || !isolation)("packaged staged JSON files", () => {
  function inScratch<A>(body: (directory: string) => A) {
    const scratch = createScratchDirectory("p2-sweep-");
    try {
      return body(scratch.path);
    } finally {
      scratch.remove();
    }
  }

  it("sweeps the three kinds at open and keeps every look-alike, the Operation log and the real files", () => {
    inScratch((directory) => {
      const result = run(directory, "sweep-temporaries");
      observed(result).toMatchObject({
        removed: Object.values(staged).sort(),
        added: [],
        kept: [
          "notes.json.tmp",
          `notes.json.${U5}.tmp`,
          "purged.json.tmp",
          `purged.json.${U5}.tmp.bak`,
          `purged.json.${UP.toUpperCase()}.tmp`,
          `${UP.toUpperCase()}.json.tmp`,
          `${U6}.sqlite.json.tmp`,
          `${U7}.json.tmp.${U5}`,
          `${U7}.json.tmp.bak`,
          `${U7}.sqlite.json.tmp`,
        ].sort(),
        real: { manifest: true, copy: true, journal: "[]" },
        nested: Object.values(staged).sort(),
        beside: true,
      });
      // Opening writes no row: max(seq) is the one of the first close.
      expect(result.seq.before).toEqual(result.seq.after);
      expect(result.seq.before).toEqual([{ seq: expect.any(Number) }]);
    });
  });

  it("does not follow a snapshots folder that is a symlink", () => {
    inScratch((directory) => {
      observed(run(directory, "sweep-symlink")).toMatchObject({
        link: true,
        listing: Object.values(staged).sort(),
      });
    });
  });

  it("leaves a running owner's files alone: a second Store is refused at the claim, before any sweep", () => {
    inScratch((directory) => {
      observed(run(directory, "sweep-owned")).toMatchObject({
        second: "Another Todo server owns this database",
        kept: [staged.journal, staged.staged, ...stagedCopies].sort(),
      });
    });
  });
});

// P3 128d243b: the staged Snapshot copies that a killed process leaves, and a
// stray that cannot be removed.
describe.skipIf(!binary || !isolation)(
  "packaged staged Snapshot copies",
  () => {
    // A flagged stray cannot be removed until its flag is cleared, so the scratch
    // folder is cleared of every flag before it goes.
    function inScratch<A>(body: (directory: string) => A) {
      const scratch = createScratchDirectory("p3-sweep-");
      try {
        return body(scratch.path);
      } finally {
        spawnSync("/usr/bin/chflags", ["-R", "nouchg", scratch.path]);
        scratch.remove();
      }
    }

    it("sweeps every staged copy and its SQLite files at open, and keeps every look-alike, the Operation log and the real files", () => {
      inScratch((directory) => {
        const result = run(directory, "sweep-staged");
        observed(result).toMatchObject({
          removed: stagedCopies,
          added: [],
          kept: [
            `${U5}.sqlite-wal`,
            `${U5}.sqlite.tmp.bak`,
            `${U5}.sqlite.tmp-other`,
            `${U5}0.sqlite.tmp`,
            `${UP.toUpperCase()}.sqlite.tmp`,
            `.restore-${UP.toUpperCase()}.sqlite`,
            `.restore-${U6}.sqlite.bak`,
            `.restore-${U6}.tmp`,
            `restore-${U6}.sqlite`,
            `x.restore-${U6}.sqlite`,
          ].sort(),
          real: { manifest: true, copy: true },
          nested: stagedCopies,
          beside: true,
          warnings: [],
        });
        expect(result.seq.before).toEqual(result.seq.after);
        expect(result.seq.before).toEqual([{ seq: expect.any(Number) }]);
      });
    });

    it("opens the Store past a stray it cannot remove, says so on stderr, and removes the others", () => {
      inScratch((directory) => {
        const result = run(directory, "sweep-undeletable");
        observed(result).toMatchObject({
          immutable: 0,
          removed: [
            staged.journal,
            `.restore-${U7}.sqlite`,
            `.restore-${U7}.sqlite-wal`,
          ].sort(),
          kept: [`${U5}.sqlite.tmp`, `${U6}.json.tmp`].sort(),
        });
        // The staged JSON sweep runs first. Its code is whatever the runtime says
        // for a file its owner cannot unlink.
        expect(result.warnings).toHaveLength(2);
        expect(result.warnings[0]).toMatch(
          new RegExp(
            `^todo-store: warning: could not remove stray ${U6}\\.json\\.tmp from the snapshots folder \\(E[A-Z]+\\); it stays and the next open tries again\\n$`,
            "u",
          ),
        );
        expect(result.warnings[1]).toBe(
          warning(`${U5}.sqlite.tmp`, "ERR_FS_EISDIR"),
        );
        expect(result.seq.before).toEqual(result.seq.after);
      });
    });
  },
);

describe.skipIf(!binary || !isolation || !v8 || !v8Task)(
  "packaged Snapshot Store on a schema-8 database",
  () => {
    function copyOld(scratch: string) {
      if (!v8) throw new Error("Set TODO_SNAPSHOT_V8_DATABASE");
      for (const name of [
        "todo.db",
        "todo.db.owner",
        "todo.db.cursor-key",
        "snapshots",
      ])
        cpSync(join(v8, name), join(scratch, name), { recursive: true });
      chmodSync(join(scratch, "snapshots"), 0o700);
      if (!v8Task) throw new Error("Set TODO_SNAPSHOT_V8_TASK");
      return v8Task;
    }

    it("takes a Snapshot of the old schema before it migrates, and leaves the stored Snapshots alone with no Purged id", () => {
      const scratch = createScratchDirectory("m64-store-");
      try {
        const task = copyOld(scratch.path);
        const result = run(scratch.path, "open-old", secret, task);
        expect(result.migrated).toBe(true);
        expect(result.version).toEqual([{ user_version: 10 }]);
        expect(result.purged).toEqual([]);
        expect(result.manifests).toEqual([
          {
            reason: "before import request",
            schema_version: 8,
            seq: 4,
            secret: true,
            version: 8,
          },
          {
            reason: "pre-migration",
            schema_version: 8,
            seq: 5,
            secret: true,
            version: 8,
          },
        ]);
        expect(result.liveSecret).toBe(true);
      } finally {
        scratch.remove();
      }
    });

    it("redacts the live History from the journal, then every stored Snapshot, including the pre-migration one", () => {
      const scratch = createScratchDirectory("m64-store-");
      try {
        const task = copyOld(scratch.path);
        writeFileSync(
          join(scratch.path, "snapshots", "purged.json"),
          JSON.stringify([task]),
          { mode: 0o600 },
        );
        const result = run(scratch.path, "open-old", secret, task);
        expect(result.purged).toEqual([{ id: task }]);
        expect(
          result.history.map(
            ({ kind, original }: { kind: string; original: string | null }) => [
              kind,
              original,
            ],
          ),
        ).toEqual([
          ["AuthChanged", null],
          ["AuthChanged", null],
          ["TaskHistoryRedacted", "TaskCreated"],
          ["TaskCreated", null],
          ["TaskCreated", null],
        ]);
        // Taken first, redacted last, and migrated by the redaction.
        expect(result.manifests).toEqual([
          {
            reason: "before import request",
            schema_version: 10,
            seq: 4,
            secret: false,
            version: 10,
          },
          {
            reason: "pre-migration",
            schema_version: 10,
            seq: 5,
            secret: false,
            version: 10,
          },
        ]);
        expect(result.liveSecret).toBe(false);
      } finally {
        scratch.remove();
      }
    });
  },
);
