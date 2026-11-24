import { BunServices } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import { HttpRefusal } from "@todo/client-core";
import {
  BadRequest,
  exitStatus,
  Forbidden,
  InternalError,
  InvalidTask,
  NotFound,
  Task,
  Unauthorized,
} from "@todo/contract";
import { Effect } from "effect";
import { CliError, Command } from "effect/cli";
import { withScratch } from "../../../harness/src/scratch.ts";
import { prepareArgv } from "../src/argv.ts";
import { cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure, invalidArgs } from "../src/output.ts";
import { manualPage } from "../src/reference.ts";
import { sessionFile } from "../src/session-files.ts";
import { snapshotCommands } from "../src/snapshot-commands.ts";
import { SnapshotId } from "../src/snapshot-shape.ts";
import { cliTrace } from "../src/trace.ts";

const Instant = Task.fields.created_at;
const snapId = SnapshotId.make("11111111-1111-1111-1111-111111111111");
const safetyId = SnapshotId.make("22222222-2222-2222-2222-222222222222");
const ts = Instant.make("2026-11-24T00:00:00.000Z");

const sampleManifest = (id = snapId, reason = "manual") => ({
  id,
  created_at: ts,
  schema_version: 12,
  seq: 5,
  size: 4096,
  reason,
  sha256: "a".repeat(64),
  path: "/tmp/snapshots/snap.sqlite",
  task_counts: [{ profile: "default", name: "Default", count: 2 }],
});

type Call = {
  readonly route: string;
  readonly profile: string | null;
  readonly input: unknown;
};

type SnapshotHandlers = Partial<
  Record<
    "create" | "list" | "show" | "restore" | "prune",
    (input: unknown) => Promise<unknown>
  >
>;

function fakeClient(handlers: SnapshotHandlers) {
  const calls: Call[] = [];
  let signedOut = 0;
  return {
    calls,
    get signedOutCount() {
      return signedOut;
    },
    client: {
      setScope: ({ profile }: { profile: string | null }) => ({
        profile,
        request: async (
          call: (api: { snapshots: SnapshotHandlers }) => Promise<unknown>,
        ) =>
          call({
            snapshots: {
              create: async (input) => {
                calls.push({ route: "snapshots.create", profile, input });
                if (handlers.create) return handlers.create(input);
                throw new Error("unexpected create");
              },
              list: async (input) => {
                calls.push({ route: "snapshots.list", profile, input });
                if (handlers.list) return handlers.list(input);
                throw new Error("unexpected list");
              },
              show: async (input) => {
                calls.push({ route: "snapshots.show", profile, input });
                if (handlers.show) return handlers.show(input);
                throw new Error("unexpected show");
              },
              restore: async (input) => {
                calls.push({ route: "snapshots.restore", profile, input });
                if (handlers.restore) return handlers.restore(input);
                throw new Error("unexpected restore");
              },
              prune: async (input) => {
                calls.push({ route: "snapshots.prune", profile, input });
                if (handlers.prune) return handlers.prune(input);
                throw new Error("unexpected prune");
              },
            },
          }),
      }),
      signOut: () => {
        signedOut += 1;
      },
    },
  };
}

async function exec(
  argv: readonly string[],
  handlers: SnapshotHandlers = {},
  options: { readonly saveSession?: boolean; readonly credName?: string } = {},
) {
  return withScratch("cli-snapshots", async (root) => {
    const database = `${root}/todo.db`;
    if (options.saveSession !== false) {
      sessionFile(
        database,
        options.credName
          ? { profile: "default", credentialProfile: options.credName }
          : { profile: "default" },
      ).save("tok_owner");
    }
    const world = fakeClient(handlers);
    const { args, format, validate } = prepareArgv(argv);
    validate();
    const stdout: string[] = [];
    const stderr: string[] = [];
    const host = {
      trace: cliTrace(undefined, "test"),
      write: (text: string, stream?: { fd?: number }) =>
        Effect.sync(() => {
          (stream === process.stderr ? stderr : stdout).push(text);
        }),
      local: () => ({
        database,
        connect: async () => ({ client: world.client }),
      }),
    } as never;
    const app = cliRoot.pipe(Command.withSubcommands([snapshotCommands(host)]));
    try {
      await Effect.runPromise(
        Command.runWith(app, { version: "test", renderErrors: false })([
          ...args,
        ]).pipe(Effect.provide(BunServices.layer)),
      );
      return {
        exitCode: 0,
        stdout: stdout.join(""),
        stderr: stderr.join(""),
        calls: world.calls,
        signedOutCount: world.signedOutCount,
      };
    } catch (error) {
      const failure = CliError.isCliError(error)
        ? invalidArgs(
            error._tag === "ShowHelp"
              ? error.errors.map(({ message }) => message).join("; ") ||
                  "a subcommand is required; run todo --help"
              : String(error),
          )
        : asCliFailure(error);
      const rendered = renderFailure(failure, format);
      return {
        exitCode: failure.exitCode,
        stdout: stdout.join("") + (format === "json" ? rendered : ""),
        stderr: stderr.join("") + (format === "json" ? "" : rendered),
        calls: world.calls,
        signedOutCount: world.signedOutCount,
      };
    }
  });
}

describe("prepareArgv snapshot flags", () => {
  it("supports --reason dash-leading values, ambiguity errors, and trace names", () => {
    const dash = prepareArgv(["snapshot", "create", "--reason", "-dash"]);
    expect(dash.command).toBe("snapshot.create");
    expect(dash.args).toContain("--reason=-dash");

    const ambig = prepareArgv(["snapshot", "create", "--reason", "--dry-run"]);
    expect(() => ambig.validate()).toThrow(/requires a value/u);

    expect(prepareArgv(["snapshot", "list"]).command).toBe("snapshot.list");
    expect(prepareArgv(["snapshot", "show", snapId]).command).toBe(
      "snapshot.show",
    );
    expect(prepareArgv(["snapshot", "restore", snapId]).command).toBe(
      "snapshot.restore",
    );
    expect(prepareArgv(["snapshot", "prune"]).command).toBe("snapshot.prune");
  });
});

describe("snapshot create", () => {
  it("defaults reason to manual, passes custom reason, and renders json/md/table", async () => {
    const defRes = await exec(["snapshot", "create", "--format", "json"], {
      create: async (input) => {
        expect(input).toEqual({ payload: { reason: "manual" } });
        return sampleManifest();
      },
    });
    expect(defRes.exitCode).toBe(0);
    expect(defRes.signedOutCount).toBe(1);
    expect(defRes.calls).toEqual([
      {
        route: "snapshots.create",
        profile: null,
        input: { payload: { reason: "manual" } },
      },
    ]);
    expect(JSON.parse(defRes.stdout)).toMatchObject({
      snapshot: { id: snapId, reason: "manual" },
    });

    const mdRes = await exec(
      ["snapshot", "create", "--reason", "before-cleanup", "--format", "md"],
      {
        create: async (input) => {
          expect(input).toEqual({ payload: { reason: "before-cleanup" } });
          return sampleManifest(snapId, "before-cleanup");
        },
      },
    );
    expect(mdRes.exitCode).toBe(0);
    expect(mdRes.stdout).toMatch(/^# Snapshots\n\n\{/u);
    expect(
      JSON.parse(mdRes.stdout.slice("# Snapshots\n\n".length)),
    ).toMatchObject({ snapshot: { reason: "before-cleanup" } });
  });

  it("checks credentials before reason, rejects empty/>1000 reasons client-side, and maps 422 reasons", async () => {
    const noSess = await exec(
      ["snapshot", "create", "--reason", "", "--format", "json"],
      {},
      { saveSession: false },
    );
    expect(noSess.exitCode).toBe(3);
    expect(noSess.calls).toEqual([]);
    expect(JSON.parse(noSess.stdout)).toMatchObject({
      code: "auth_required",
    });

    for (const reason of ["", "x".repeat(1001)]) {
      const bad = await exec([
        "snapshot",
        "create",
        "--reason",
        reason,
        "--format",
        "json",
      ]);
      expect(bad.exitCode).toBe(2);
      expect(bad.calls).toEqual([]);
      expect(JSON.parse(bad.stdout)).toMatchObject({
        code: "invalid_args",
        message: "Snapshot reason must contain 1 to 500 characters",
      });
    }

    const blankRes = await exec(
      ["snapshot", "create", "--reason", "   ", "--format", "json"],
      {
        create: async () => {
          throw new HttpRefusal(
            422,
            new InvalidTask({
              ...exitStatus(2),
              message: "Snapshot reason must contain 1 to 500 characters",
            }),
          );
        },
      },
    );
    expect(blankRes.exitCode).toBe(2);
    expect(JSON.parse(blankRes.stdout)).toMatchObject({
      code: "invalid_args",
      message: "Snapshot reason must contain 1 to 500 characters",
    });
  });
});

describe("snapshot list and show", () => {
  it("lists empty/populated manifests and maps 401/403 to auth_required", async () => {
    const empty = await exec(["snapshot", "list", "--format", "json"], {
      list: async () => ({ snapshots: [], last_snapshot_at: null }),
    });
    expect(empty.exitCode).toBe(0);
    expect(JSON.parse(empty.stdout)).toMatchObject({
      snapshots: [],
      last_snapshot_at: null,
    });

    const tbl = await exec(["snapshot", "list", "--format", "table"], {
      list: async () => ({
        snapshots: [sampleManifest()],
        last_snapshot_at: ts,
      }),
    });
    expect(tbl.exitCode).toBe(0);
    expect(tbl.stdout).toMatch(/^# Snapshots\n\n\{/u);

    for (const err of [
      () =>
        new HttpRefusal(
          403,
          new Forbidden({ ...exitStatus(3), message: "owner_required" }),
        ),
      () =>
        new HttpRefusal(
          401,
          new Unauthorized({ ...exitStatus(3), message: "invalid_credential" }),
        ),
    ]) {
      const denied = await exec(["snapshot", "list", "--format", "json"], {
        list: async () => {
          throw err();
        },
      });
      expect(denied.exitCode).toBe(3);
      expect(denied.signedOutCount).toBe(1);
      expect(JSON.parse(denied.stdout)).toMatchObject({
        code: "auth_required",
        message: "invalid or expired session; run todo login --profile default",
      });
    }
  });

  it("shows one snapshot, validates UUID before calling API, and maps 404/422", async () => {
    const ok = await exec(
      [
        "snapshot",
        "show",
        snapId,
        "--credential-profile",
        "owner-cred",
        "--format",
        "json",
      ],
      {
        show: async (input) => {
          expect(input).toEqual({ params: { snapshot: snapId } });
          return sampleManifest();
        },
      },
      { credName: "owner-cred" },
    );
    expect(ok.exitCode).toBe(0);
    expect(JSON.parse(ok.stdout)).toMatchObject({ snapshot: { id: snapId } });

    const badId = await exec([
      "snapshot",
      "show",
      "not-a-uuid",
      "--format",
      "json",
    ]);
    expect(badId.exitCode).toBe(2);
    expect(badId.calls).toEqual([]);
    expect(JSON.parse(badId.stdout)).toMatchObject({
      code: "invalid_args",
      message: "Snapshot ID must be a UUID from snapshot list",
    });

    const notFound = await exec(
      ["snapshot", "show", snapId, "--format", "json"],
      {
        show: async () => {
          throw new HttpRefusal(
            404,
            new NotFound({
              ...exitStatus(3),
              message: "Snapshot not found; run todo snapshot list",
            }),
          );
        },
      },
    );
    expect(notFound.exitCode).toBe(3);
    expect(JSON.parse(notFound.stdout)).toMatchObject({
      code: "not_found",
      message: "Snapshot not found; run todo snapshot list",
    });

    const symlink = await exec(
      ["snapshot", "show", snapId, "--format", "json"],
      {
        show: async () => {
          throw new HttpRefusal(
            422,
            new InvalidTask({
              ...exitStatus(2),
              message: "Snapshot must be a regular file",
            }),
          );
        },
      },
    );
    expect(symlink.exitCode).toBe(2);
    expect(JSON.parse(symlink.stdout)).toMatchObject({
      code: "invalid_snapshot",
      message: "Snapshot must be a regular file",
    });
  });
});

describe("snapshot restore and prune", () => {
  it("lifts operation_position to top level on JSON restore apply, omits it on md/dry-run, and maps refusals", async () => {
    const report = {
      operation_position: { generation: "gen-2", seq: 9 },
      id: snapId,
      dry_run: false,
      seq_before: 10,
      seq_after: 8,
      seq_delta: -2,
      task_counts: [
        { profile: "default", name: "Default", before: 5, after: 4 },
      ],
      safety_snapshot: sampleManifest(safetyId, "pre-restore"),
      generation: "gen-2",
    };

    const jsonApply = await exec(
      ["snapshot", "restore", snapId, "--format", "json"],
      {
        restore: async (input) => {
          expect(input).toEqual({
            params: { snapshot: snapId },
            payload: { dry_run: false },
          });
          return report;
        },
      },
    );
    expect(jsonApply.exitCode).toBe(0);
    const parsed = JSON.parse(jsonApply.stdout);
    expect(parsed.operation_position).toEqual({ generation: "gen-2", seq: 9 });
    expect("operation_position" in parsed.restore).toBe(false);
    expect(parsed.restore.safety_snapshot.id).toBe(safetyId);

    const mdApply = await exec(
      ["snapshot", "restore", snapId, "--format", "md"],
      {
        restore: async () => report,
      },
    );
    expect(mdApply.exitCode).toBe(0);
    const mdJson = JSON.parse(mdApply.stdout.slice("# Snapshots\n\n".length));
    expect("operation_position" in mdJson).toBe(false);

    const dryRes = await exec(
      ["snapshot", "restore", snapId, "--dry-run", "--format", "json"],
      {
        restore: async (input) => {
          expect(input).toEqual({
            params: { snapshot: snapId },
            payload: { dry_run: true },
          });
          return {
            id: snapId,
            dry_run: true,
            seq_before: 10,
            seq_after: 8,
            seq_delta: -2,
            task_counts: [],
            safety_snapshot: null,
            generation: "gen-1",
          };
        },
      },
    );
    expect(dryRes.exitCode).toBe(0);
    expect("operation_position" in JSON.parse(dryRes.stdout)).toBe(false);

    const badUuid = await exec([
      "snapshot",
      "restore",
      "bad",
      "--format",
      "json",
    ]);
    expect(badUuid.exitCode).toBe(2);
    expect(badUuid.calls).toEqual([]);

    const missing = await exec(
      ["snapshot", "restore", snapId, "--format", "json"],
      {
        restore: async () => {
          throw new HttpRefusal(
            404,
            new NotFound({
              ...exitStatus(3),
              message: "Snapshot not found; run todo snapshot list",
            }),
          );
        },
      },
    );
    expect(missing.exitCode).toBe(3);
    expect(JSON.parse(missing.stdout)).toMatchObject({ code: "not_found" });

    const newer = await exec(
      ["snapshot", "restore", snapId, "--format", "json"],
      {
        restore: async () => {
          throw new HttpRefusal(
            422,
            new InvalidTask({
              ...exitStatus(2),
              message:
                "Snapshot uses a newer schema; upgrade Todo before restoring",
            }),
          );
        },
      },
    );
    expect(newer.exitCode).toBe(2);
    expect(JSON.parse(newer.stdout)).toMatchObject({ code: "newer_schema" });

    const corrupt = await exec(
      ["snapshot", "restore", snapId, "--format", "json"],
      {
        restore: async () => {
          throw new HttpRefusal(
            422,
            new InvalidTask({
              ...exitStatus(2),
              message: "Snapshot checksum mismatch; choose another Snapshot",
            }),
          );
        },
      },
    );
    expect(corrupt.exitCode).toBe(2);
    expect(JSON.parse(corrupt.stdout)).toMatchObject({
      code: "invalid_snapshot",
    });

    const badReq = await exec(
      ["snapshot", "restore", snapId, "--format", "json"],
      {
        restore: async () => {
          throw new HttpRefusal(
            400,
            new BadRequest({ ...exitStatus(2), message: "Invalid request" }),
          );
        },
      },
    );
    expect(badReq.exitCode).toBe(2);
    expect(JSON.parse(badReq.stdout)).toMatchObject({ code: "invalid_args" });

    const fault = await exec(
      ["snapshot", "restore", snapId, "--format", "json"],
      {
        restore: async () => {
          throw new HttpRefusal(
            500,
            new InternalError({
              ...exitStatus(1),
              message: "Snapshot operation failed",
            }),
          );
        },
      },
    );
    expect(fault.exitCode).toBe(1);
    expect(JSON.parse(fault.stdout)).toMatchObject({
      code: "runtime_error",
      message: "Snapshot operation failed",
    });
  });

  it("prunes snapshots in dry-run and live modes and renders manual pages", async () => {
    const pruneDry = await exec(
      ["snapshot", "prune", "--dry-run", "--format", "json"],
      {
        prune: async (input) => {
          expect(input).toEqual({ payload: { dry_run: true } });
          return { dry_run: true, removed: [sampleManifest()], retained: 1 };
        },
      },
    );
    expect(pruneDry.exitCode).toBe(0);
    expect(JSON.parse(pruneDry.stdout)).toMatchObject({
      prune: { dry_run: true, retained: 1 },
    });

    const pruneLive = await exec(["snapshot", "prune"], {
      prune: async (input) => {
        expect(input).toEqual({ payload: { dry_run: false } });
        return { dry_run: false, removed: [], retained: 2 };
      },
    });
    expect(pruneLive.exitCode).toBe(0);
    expect(pruneLive.stdout).toMatch(/^# Snapshots\n\n\{/u);

    const dirErr = await exec(["snapshot", "prune", "--format", "json"], {
      prune: async () => {
        throw new HttpRefusal(
          422,
          new InvalidTask({
            ...exitStatus(2),
            message: "Snapshot directory must be a private directory",
          }),
        );
      },
    });
    expect(dirErr.exitCode).toBe(2);
    expect(JSON.parse(dirErr.stdout)).toMatchObject({
      code: "invalid_snapshot",
    });

    for (const name of [
      "snapshot",
      "snapshot create",
      "snapshot list",
      "snapshot show",
      "snapshot restore",
      "snapshot prune",
    ] as const) {
      const page = manualPage(name);
      expect(page, name).toContain("A stored credential is required.");
      expect(page, name).toContain("No Task Versions change.");
    }
    expect(manualPage("snapshot create")).toContain("--reason <text>");
    expect(manualPage("snapshot restore")).toContain(
      "todo snapshot restore <snapshot-id> [--dry-run]",
    );
  });
});
