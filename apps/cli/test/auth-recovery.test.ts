import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { HttpRefusal } from "@todo/client-core";
import { exitStatus, Forbidden, Unauthorized } from "@todo/contract";
import { Effect, Option } from "effect";
import { Command } from "effect/cli";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { prepareArgv } from "../src/argv.ts";
import {
  expiredSessionMessage,
  formatLoginRecoveryCommand,
  formatRemainingExpiry,
  formatShellArg,
  formatWhoamiLine,
  missingCredentialMessage,
  parseCredentialSelectionFromArgv,
  selectionFromConfig,
} from "../src/auth-recovery.ts";
import type { CommandHost } from "../src/command-context.ts";
import { asCliFailure, attachAuthRecovery, CliFailure } from "../src/output.ts";
import { cliCommandTree } from "../src/program.ts";
import { sessionFile } from "../src/session-files.ts";
import { cliTrace } from "../src/trace.ts";

const repoRoot = resolve(import.meta.dirname, "../../..");
const programModuleUrl = new URL("../src/program.ts", import.meta.url).href;

it("quotes shell arguments only when unsafe and formats exact todo login recovery commands", () => {
  expect(formatShellArg("default")).toBe("default");
  expect(formatShellArg("rewrite")).toBe("rewrite");
  expect(formatShellArg("team/ops@2026:v1_a-b.c")).toBe(
    "team/ops@2026:v1_a-b.c",
  );
  expect(formatShellArg("Work Space")).toBe("'Work Space'");
  expect(formatShellArg("o'clock")).toBe("'o'\\''clock'");
  expect(formatShellArg("-weird")).toBe("'-weird'");
  expect(formatShellArg("")).toBe("''");
  expect(formatShellArg("$HOME;rm")).toBe("'$HOME;rm'");

  expect(formatLoginRecoveryCommand({ profile: "default" })).toBe(
    "todo login --profile default",
  );
  expect(
    formatLoginRecoveryCommand({
      profile: "Work Space",
      credentialProfile: "ops cred",
    }),
  ).toBe("todo login --profile 'Work Space' --credential-profile 'ops cred'");
  expect(expiredSessionMessage({ profile: "rewrite" })).toBe(
    "invalid or expired session; run todo login --profile rewrite",
  );
  expect(missingCredentialMessage({ profile: "rewrite" })).toBe(
    "run todo login --profile rewrite",
  );
  expect(
    missingCredentialMessage({
      profile: "Work Space",
      credentialProfile: "ops cred",
    }),
  ).toBe(
    "No stored credential for credential Profile \"ops cred\". Run todo login --profile 'Work Space' --credential-profile 'ops cred'.",
  );
  expect(
    selectionFromConfig({
      profile: "work",
      credentialProfile: Option.none(),
    }),
  ).toEqual({ profile: "work" });
  expect(
    selectionFromConfig({
      profile: "work",
      credentialProfile: Option.some("ci"),
    }),
  ).toEqual({ profile: "work", credentialProfile: "ci" });
});

it("parses --profile and --credential-profile from argv ahead of --", () => {
  expect(parseCredentialSelectionFromArgv(["whoami"])).toEqual({
    profile: "default",
  });
  expect(
    parseCredentialSelectionFromArgv([
      "list",
      "--profile",
      "work",
      "--credential-profile",
      "ops",
    ]),
  ).toEqual({ profile: "work", credentialProfile: "ops" });
  expect(
    parseCredentialSelectionFromArgv([
      "list",
      "--profile=first",
      "--profile=Work Space",
      "--credential-profile=team-cred",
    ]),
  ).toEqual({ profile: "Work Space", credentialProfile: "team-cred" });
  expect(
    parseCredentialSelectionFromArgv([
      "add",
      "--profile",
      "",
      "--credential-profile",
      "--format",
      "json",
      "--",
      "--profile",
      "ignored",
      "--credential-profile",
      "ignored-cred",
    ]),
  ).toEqual({ profile: "default" });
});

it("enriches HTTP 401/403 expired sessions without affecting profile_scope or non-session auth_required", () => {
  const err401 = new HttpRefusal(
    401,
    new Unauthorized({ ...exitStatus(3), message: "expired" }),
  );
  const err403 = new HttpRefusal(
    403,
    new Forbidden({ ...exitStatus(3), message: "owner_required" }),
  );
  const scope403 = new HttpRefusal(
    403,
    new Forbidden({ ...exitStatus(3), message: "profile_scope" }),
  );

  const untagged401 = asCliFailure(err401);
  expect(untagged401.code).toBe("auth_required");
  expect(untagged401.message).toBe("invalid or expired session");
  expect(untagged401.expiredSession).toBe(true);

  const enriched401 = attachAuthRecovery(untagged401, { profile: "rewrite" });
  expect(enriched401.message).toBe(
    "invalid or expired session; run todo login --profile rewrite",
  );
  expect(enriched401.expiredSession).toBe(false);

  const direct403 = asCliFailure(err403, {
    profile: "Work Space",
    credentialProfile: "ops",
  });
  expect(direct403.message).toBe(
    "invalid or expired session; run todo login --profile 'Work Space' --credential-profile ops",
  );

  const scopeFailure = asCliFailure(scope403, { profile: "work" });
  expect(scopeFailure.exitCode).toBe(3);
  expect(scopeFailure.code).toBe("not_found");
  expect(scopeFailure.message).toBe(
    "Profile not found; run todo init --profile <name>",
  );
  expect(attachAuthRecovery(scopeFailure, { profile: "work" }).message).toBe(
    "Profile not found; run todo init --profile <name>",
  );

  const shortPassphrase = new CliFailure(
    3,
    "auth_required",
    "invalid or expired session",
  );
  expect(shortPassphrase.expiredSession).toBe(false);
  expect(attachAuthRecovery(shortPassphrase, { profile: "work" }).message).toBe(
    "invalid or expired session",
  );

  const wrongPassphrase = new CliFailure(
    3,
    "auth_required",
    "incorrect owner passphrase",
  );
  expect(attachAuthRecovery(wrongPassphrase, { profile: "work" }).message).toBe(
    "incorrect owner passphrase",
  );
});

it("formats whoami remaining durations and 24-hour renewal boundary deterministically", () => {
  expect(formatRemainingExpiry(-1000)).toBe("expires now");
  expect(formatRemainingExpiry(0)).toBe("expires now");
  expect(formatRemainingExpiry(59_000)).toBe("in <1m");
  expect(formatRemainingExpiry(45 * 60_000)).toBe("in 45m");
  expect(formatRemainingExpiry(3_600_000)).toBe("in 1h");
  expect(formatRemainingExpiry(12 * 3_600_000 + 30 * 60_000)).toBe(
    "in 12h 30m",
  );
  expect(formatRemainingExpiry(24 * 3_600_000)).toBe("in 1d");
  expect(formatRemainingExpiry((6 * 24 + 23) * 3_600_000)).toBe("in 6d 23h");

  const expiresAt = "2030-01-08T00:00:00Z";
  const expiresMs = Date.parse(expiresAt);

  expect(
    formatWhoamiLine({
      profileId: "work",
      expiresAt,
      nowMs: expiresMs - 24 * 3_600_000,
      selection: { profile: "work" },
    }),
  ).toBe("owner (work) expires 2030-01-08T00:00:00Z (in 1d)\n");

  expect(
    formatWhoamiLine({
      profileId: "work",
      expiresAt,
      nowMs: expiresMs - (23 * 3_600_000 + 59 * 60_000 + 59_000),
      selection: { profile: "rewrite" },
    }),
  ).toBe(
    "owner (work) expires 2030-01-08T00:00:00Z (in 23h 59m; renew with todo login --profile rewrite)\n",
  );

  expect(
    formatWhoamiLine({
      profileId: "work",
      expiresAt,
      nowMs: expiresMs - 59_000,
      selection: { profile: "Work Space", credentialProfile: "ci" },
    }),
  ).toBe(
    "owner (work) expires 2030-01-08T00:00:00Z (in <1m; renew with todo login --profile 'Work Space' --credential-profile ci)\n",
  );

  expect(
    formatWhoamiLine({
      profileId: "work",
      expiresAt: "not-a-timestamp",
      nowMs: 0,
      selection: { profile: "default" },
    }),
  ).toBe("owner (work) expires not-a-timestamp\n");
});

it("enriches untagged HTTP 401 from cliCommandTree list and reads missing credentials safely in scratch", async () => {
  const scratch = createScratchDirectory("cli-auth-recovery-");
  try {
    const database = join(scratch.path, ".todo", "todo.db");
    const credDir = `${database}.credentials`;

    // Direct sessionFile().read() checks without touching HOME.
    expect(() => sessionFile(database, { profile: "rewrite" }).read()).toThrow(
      "run todo login --profile rewrite",
    );
    expect(() =>
      sessionFile(database, {
        profile: "Work Space",
        credentialProfile: "ops cred",
      }).read(),
    ).toThrow(
      "No stored credential for credential Profile \"ops cred\". Run todo login --profile 'Work Space' --credential-profile 'ops cred'.",
    );
    expect(readdirSync(scratch.path)).toEqual([]);

    // Command tree `list` (untouched task-reads/task-commands) failing with HTTP 401 -> attachAuthRecovery enriches it.
    sessionFile(database, { profile: "rewrite" }).save("ses_expired");
    const host: CommandHost = {
      trace: cliTrace("list", "test"),
      write: () => Effect.void,
      graphMermaid: false,
      local: () =>
        ({
          database,
          mode: "server",
          async connect() {
            return {
              client: {
                signOut() {},
                setScope() {
                  return {
                    async request() {
                      throw new HttpRefusal(
                        401,
                        new Unauthorized({
                          ...exitStatus(3),
                          message: "expired",
                        }),
                      );
                    },
                  };
                },
              },
            };
          },
        }) as unknown as ReturnType<CommandHost["local"]>,
    };
    const rawArgv = [
      "list",
      "--db",
      database,
      "--profile",
      "rewrite",
      "--format",
      "json",
    ];
    const prepared = prepareArgv(rawArgv);
    let caught: unknown;
    try {
      await Effect.runPromise(
        Command.runWith(
          cliCommandTree(host, join(scratch.path, ".todo")) as never,
          {
            version: "test",
            renderErrors: false,
          },
        )(prepared.args).pipe(Effect.provide(BunServices.layer)) as never,
      );
    } catch (error) {
      caught = error;
    }
    const finalFailure = attachAuthRecovery(
      asCliFailure(caught),
      parseCredentialSelectionFromArgv(rawArgv),
    );
    expect(finalFailure.exitCode).toBe(3);
    expect(finalFailure.code).toBe("auth_required");
    expect(finalFailure.message).toBe(
      "invalid or expired session; run todo login --profile rewrite",
    );

    // End-to-end runCli under isolated scratch HOME.
    const subHome = join(scratch.path, "subhome");
    const subDb = join(subHome, "todo.db");
    const res = spawnSync(
      "bun",
      [
        "-e",
        `const { runCli } = await import(${JSON.stringify(programModuleUrl)}); process.exitCode = await runCli(process.argv.slice(1), "test");`,
        "whoami",
        "--db",
        subDb,
        "--profile",
        "rewrite",
        "--format",
        "json",
      ],
      {
        cwd: repoRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          HOME: subHome,
          USERPROFILE: subHome,
          NO_COLOR: "1",
        },
      },
    );
    expect(res.status).toBe(3);
    expect(JSON.parse(res.stdout)).toMatchObject({
      code: "auth_required",
      message: "run todo login --profile rewrite",
      exit_code: 3,
    });
    // Windows keeps the lock's own file here as well.
    expect(
      readdirSync(credDir).filter((name) => name !== ".session.lock").length,
    ).toBe(1);
  } finally {
    scratch.remove();
  }
}, 30_000);
