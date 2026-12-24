import {
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { isPrivate } from "../../../scripts/test-files.ts";
import { prepareArgv } from "../src/argv.ts";
import {
  CLI_STATE_FILE,
  clearActiveProfile,
  readCliState,
  resolveDefaultCliProfile,
  writeActiveProfile,
} from "../src/cli-state.ts";
import {
  formatDesktopDraftHint,
  readDesktopDraftHint,
  readDesktopOtherProfileDrafts,
  resolveDesktopStatePath,
  shouldEmitDesktopDraftHint,
} from "../src/desktop-draft-hint.ts";
import { runCli } from "../src/program.ts";
import { manualPage, schemaOutput } from "../src/reference.ts";

async function captureRunCli(
  argv: readonly string[],
  options: {
    readonly home: string;
    readonly env?: Record<string, string | undefined>;
  },
) {
  const origStdoutWrite = process.stdout.write.bind(process.stdout);
  const origStderrWrite = process.stderr.write.bind(process.stderr);
  const prevEnv = new Map<string, string | undefined>();
  for (const [key, val] of Object.entries(options.env ?? {})) {
    prevEnv.set(key, process.env[key]);
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }

  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    stdoutChunks.push(
      typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"),
    );
    const cb = rest.find((arg) => typeof arg === "function") as
      | ((err?: Error | null) => void)
      | undefined;
    cb?.(null);
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    stderrChunks.push(
      typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"),
    );
    const cb = rest.find((arg) => typeof arg === "function") as
      | ((err?: Error | null) => void)
      | undefined;
    cb?.(null);
    return true;
  }) as typeof process.stderr.write;

  try {
    const exitCode = await runCli(argv, "test", { home: options.home });
    return {
      exitCode,
      stdout: stdoutChunks.join(""),
      stderr: stderrChunks.join(""),
    };
  } finally {
    process.stdout.write = origStdoutWrite;
    process.stderr.write = origStderrWrite;
    for (const [key, prev] of prevEnv.entries()) {
      if (prev === undefined) delete process.env[key];
      else process.env[key] = prev;
    }
  }
}

function makeDesktopStateJson(
  profiles: Record<
    string,
    {
      readonly quickAddDraft?: string;
      readonly editorDrafts?: Record<
        string,
        {
          readonly taskId: string;
          readonly title: string;
          readonly updatedAt: string;
        }
      >;
      readonly profileName?: string;
    }
  >,
) {
  return JSON.stringify({
    version: 1,
    profiles: Object.fromEntries(
      Object.entries(profiles).map(([id, entry]) => [
        id,
        {
          ...(entry.quickAddDraft !== undefined
            ? { quickAddDraft: entry.quickAddDraft }
            : {}),
          ...(entry.editorDrafts !== undefined
            ? { editorDrafts: entry.editorDrafts }
            : {}),
          ...(entry.profileName !== undefined
            ? {
                cursorState: {
                  cursor: "c1",
                  generation: "initial",
                  through: { generation: "initial", seq: 1 },
                  viewClock: {
                    now: "2026-11-30T10:00:00Z",
                    day: "2026-11-30",
                    time_zone: "UTC",
                  },
                  materializedView: {
                    profile_id: id,
                    cursor: "c1",
                    through: { generation: "initial", seq: 1 },
                    view_clock: {
                      now: "2026-11-30T10:00:00Z",
                      day: "2026-11-30",
                      time_zone: "UTC",
                    },
                    tasks: [],
                    dependencies: [],
                    graph: [],
                    series: [],
                    catalog: {
                      profile: {
                        id,
                        name: entry.profileName,
                        created_at: "2026-11-30T10:00:00Z",
                        updated_at: "2026-11-30T10:00:00Z",
                      },
                      projects: [],
                      tags: [],
                      counts: {
                        all: 0,
                        today: 0,
                        overdue: 0,
                        scheduled: 0,
                        inbox: 0,
                      },
                      views: {
                        all: [],
                        today: [],
                        overdue: [],
                        scheduled: [],
                        inbox: [],
                      },
                      dependency_order: [],
                      lightest_first: [],
                    },
                  },
                },
              }
            : {}),
        },
      ]),
    ),
  });
}

describe("M8-5 UX #6 CLI: todo profile use & cli-state.json", () => {
  it("persists and clears active_profile at 0o600 and falls back cleanly on missing/corrupt state", () => {
    const scratch = createScratchDirectory("m85-cli-state-");
    try {
      const configDir = join(scratch.path, ".todo");
      expect(readCliState(configDir)).toEqual({ active_profile: null });
      expect(resolveDefaultCliProfile(configDir)).toBe("default");
      expect(existsSync(configDir)).toBe(false);

      expect(writeActiveProfile(configDir, "work")).toEqual({
        active_profile: "work",
      });
      const statePath = join(configDir, CLI_STATE_FILE);
      expect(existsSync(statePath)).toBe(true);
      expect(isPrivate(statePath)).toBe(true);
      expect(resolveDefaultCliProfile(configDir)).toBe("work");

      expect(clearActiveProfile(configDir)).toEqual({ active_profile: null });
      expect(resolveDefaultCliProfile(configDir)).toBe("default");

      writeFileSync(statePath, "{corrupt json!!!");
      expect(readCliState(configDir)).toEqual({ active_profile: null });
      expect(resolveDefaultCliProfile(configDir)).toBe("default");

      for (const bad of ["", "   ", "__proto__", "bad\nname"]) {
        expect(() => writeActiveProfile(configDir, bad)).toThrow();
      }
    } finally {
      scratch.remove();
    }
  });

  it("runs todo profile use <name> and --clear via runCli, validates args, and preserves --profile override", async () => {
    const scratch = createScratchDirectory("m85-cli-profile-use-");
    try {
      const home = join(scratch.path, "home");
      mkdirSync(home, { recursive: true, mode: 0o700 });
      const configDir = join(home, ".todo");
      // Pre-mark first-run disclaimer seen so stderr stays deterministic in tests
      mkdirSync(configDir, { recursive: true, mode: 0o700 });
      writeFileSync(
        join(configDir, ".first_run_disclaimer_seen"),
        "2026-11-30T00:00:00Z",
        { mode: 0o600 },
      );

      const useWork = await captureRunCli(
        ["profile", "use", "work", "--format", "json"],
        { home },
      );
      expect(useWork.exitCode).toBe(0);
      expect(useWork.stderr).toBe("");
      expect(JSON.parse(useWork.stdout)).toMatchObject({
        active_profile: "work",
        effective_profile: "work",
        cleared: false,
      });
      expect(resolveDefaultCliProfile(configDir)).toBe("work");

      // Default profile resolution when --profile is omitted picks up "work"
      const whoamiFromState = await captureRunCli(
        ["whoami", "--format", "json"],
        { home },
      );
      expect(whoamiFromState.exitCode).toBe(3);
      expect(whoamiFromState.stderr).toBe("");
      expect(JSON.parse(whoamiFromState.stdout)).toMatchObject({
        code: "auth_required",
        message: "run todo login --profile work",
      });

      // Explicit --profile always wins over cli-state.json
      const whoamiExplicit = await captureRunCli(
        ["whoami", "--profile", "personal", "--format", "json"],
        { home },
      );
      expect(whoamiExplicit.exitCode).toBe(3);
      expect(whoamiExplicit.stderr).toBe("");
      expect(JSON.parse(whoamiExplicit.stdout)).toMatchObject({
        code: "auth_required",
        message: "run todo login --profile personal",
      });

      // Clear active profile
      const cleared = await captureRunCli(
        ["profile", "use", "--clear", "--format", "json"],
        { home },
      );
      expect(cleared.exitCode).toBe(0);
      expect(cleared.stderr).toBe("");
      expect(JSON.parse(cleared.stdout)).toMatchObject({
        active_profile: null,
        effective_profile: "default",
        cleared: true,
      });

      const whoamiCleared = await captureRunCli(
        ["whoami", "--format", "json"],
        { home },
      );
      expect(JSON.parse(whoamiCleared.stdout)).toMatchObject({
        code: "auth_required",
        message: "run todo login --profile default",
      });

      // Argument validation errors
      const neither = await captureRunCli(
        ["profile", "use", "--format", "json"],
        {
          home,
        },
      );
      expect(neither.exitCode).toBe(2);
      const both = await captureRunCli(
        ["profile", "use", "work", "--clear", "--format", "json"],
        { home },
      );
      expect(both.exitCode).toBe(2);

      // Schema & manual registration checks
      expect(schemaOutput("profile use", false)).toBeDefined();
      expect(manualPage("profile use")).toContain("todo profile use");
    } finally {
      scratch.remove();
    }
  });
});

describe("M8-5 UX #6 CLI: read-only desktop draft awareness hint", () => {
  it("resolves desktop state.json read-only, ignores ENOENT/corrupt JSON, and excludes current profile by id or name", () => {
    const scratch = createScratchDirectory("m85-cli-draft-hint-");
    try {
      const home = join(scratch.path, "home");
      const defaultStatePath = resolveDesktopStatePath({ home, env: {} });
      expect(defaultStatePath).toBe(
        join(home, "Library", "Application Support", "todo-v2", "state.json"),
      );
      expect(
        readDesktopDraftHint({ home, currentProfile: "work", env: {} }),
      ).toBeUndefined();
      expect(existsSync(home)).toBe(false);

      mkdirSync(join(home, "Library", "Application Support", "todo-v2"), {
        recursive: true,
        mode: 0o700,
      });
      writeFileSync(defaultStatePath, "{broken", { mode: 0o600 });
      expect(
        readDesktopDraftHint({ home, currentProfile: "work", env: {} }),
      ).toBeUndefined();

      writeFileSync(
        defaultStatePath,
        makeDesktopStateJson({
          work: { quickAddDraft: "Same profile draft", profileName: "Work" },
          home: {
            quickAddDraft: "Buy groceries",
            profileName: "Home",
          },
          ops: {
            profileName: "Ops",
            editorDrafts: {
              "t-1": {
                taskId: "t-1",
                title: "Rotate keys",
                updatedAt: "2026-11-30T10:00:00Z",
              },
            },
          },
        }),
        { mode: 0o600 },
      );

      const othersById = readDesktopOtherProfileDrafts({
        home,
        currentProfile: "work",
        env: {},
      });
      expect(othersById.map((d) => d.profileId)).toEqual(["home", "ops"]);
      expect(formatDesktopDraftHint(othersById)).toBe(
        "Note: Unsaved desktop drafts in other Profiles: Home, Ops.\n",
      );

      const othersByName = readDesktopOtherProfileDrafts({
        home,
        currentProfile: "Work",
        env: {},
      });
      expect(othersByName.map((d) => d.profileId)).toEqual(["home", "ops"]);

      const single = readDesktopOtherProfileDrafts({
        home,
        currentProfile: "work",
        env: {},
      }).filter((d) => d.profileId === "home");
      expect(formatDesktopDraftHint(single)).toBe(
        'Note: Unsaved desktop draft in Profile "Home".\n',
      );

      // TODO_DESKTOP_USER_DATA override is respected
      const customUserData = join(scratch.path, "custom-desktop");
      mkdirSync(customUserData, { recursive: true });
      writeFileSync(
        join(customUserData, "state.json"),
        makeDesktopStateJson({
          personal: { quickAddDraft: "Call dentist", profileName: "Personal" },
        }),
      );
      expect(
        readDesktopDraftHint({
          home,
          currentProfile: "work",
          env: { TODO_DESKTOP_USER_DATA: customUserData },
        }),
      ).toBe('Note: Unsaved desktop draft in Profile "Personal".\n');
    } finally {
      scratch.remove();
    }
  });

  it("emits single-line stderr hint on md/table human commands, never on --format json, and never on read-only meta commands", async () => {
    const scratch = createScratchDirectory("m85-cli-draft-runcli-");
    try {
      const home = join(scratch.path, "home");
      const desktopDir = join(
        home,
        "Library",
        "Application Support",
        "todo-v2",
      );
      mkdirSync(desktopDir, { recursive: true, mode: 0o700 });
      const stateFile = join(desktopDir, "state.json");
      writeFileSync(
        stateFile,
        makeDesktopStateJson({
          personal: { quickAddDraft: "Call dentist", profileName: "Personal" },
        }),
        { mode: 0o600 },
      );
      const desktopStatBefore = statSync(stateFile);

      // Pre-mark first-run so only our desktop hint appears on stderr
      const configDir = join(home, ".todo");
      mkdirSync(configDir, { recursive: true, mode: 0o700 });
      writeFileSync(
        join(configDir, ".first_run_disclaimer_seen"),
        "2026-11-30T00:00:00Z",
        { mode: 0o600 },
      );

      // Human md output on `profile use work` emits stderr note about Personal
      const mdRes = await captureRunCli(["profile", "use", "work"], { home });
      expect(mdRes.exitCode).toBe(0);
      expect(mdRes.stdout).toBe('Active Profile set to "work"\n');
      expect(mdRes.stderr).toBe(
        'Note: Unsaved desktop draft in Profile "Personal".\n',
      );

      // Human table output emits stderr note too
      const tableRes = await captureRunCli(
        ["profile", "use", "work", "--format", "table"],
        { home },
      );
      expect(tableRes.exitCode).toBe(0);
      expect(tableRes.stderr).toBe(
        'Note: Unsaved desktop draft in Profile "Personal".\n',
      );

      // --format json NEVER emits stderr hint and keeps stdout pure JSON
      const jsonRes = await captureRunCli(
        ["profile", "use", "work", "--format", "json"],
        { home },
      );
      expect(jsonRes.exitCode).toBe(0);
      expect(jsonRes.stderr).toBe("");
      expect(() => JSON.parse(jsonRes.stdout)).not.toThrow();

      // Switching to the profile that has the draft suppresses the hint
      const sameRes = await captureRunCli(["profile", "use", "personal"], {
        home,
      });
      expect(sameRes.exitCode).toBe(0);
      expect(sameRes.stderr).toBe("");

      // Read-only meta commands never emit the hint or modify HOME
      const metaHome = join(scratch.path, "meta-home");
      mkdirSync(join(metaHome, "Library", "Application Support", "todo-v2"), {
        recursive: true,
        mode: 0o700,
      });
      writeFileSync(
        join(
          metaHome,
          "Library",
          "Application Support",
          "todo-v2",
          "state.json",
        ),
        makeDesktopStateJson({
          personal: { quickAddDraft: "Call dentist", profileName: "Personal" },
        }),
        { mode: 0o600 },
      );
      for (const argv of [
        ["--help"],
        ["--version"],
        ["schema", "--list"],
        ["man", "list"],
        ["completion", "zsh"],
        ["config", "show"],
      ]) {
        const res = await captureRunCli(argv, { home: metaHome });
        expect(res.exitCode, argv.join(" ")).toBe(0);
        expect(res.stderr, argv.join(" ")).toBe("");
        expect(
          readdirSync(metaHome).filter((n) => n !== "Library"),
          argv.join(" "),
        ).toEqual([]);
      }

      // Guard helper checks
      expect(
        shouldEmitDesktopDraftHint({
          command: "list",
          format: "json",
          help: false,
          humanHelp: false,
          graphMermaid: false,
        }),
      ).toBe(false);
      expect(
        shouldEmitDesktopDraftHint({
          command: "list",
          format: "md",
          help: false,
          humanHelp: false,
          graphMermaid: false,
        }),
      ).toBe(true);
      expect(
        shouldEmitDesktopDraftHint({
          command: "config.show",
          format: "md",
          help: false,
          humanHelp: false,
          graphMermaid: false,
        }),
      ).toBe(false);
      expect(prepareArgv(["profile", "use", "work"]).readOnly).toBe(false);

      const desktopStatAfter = statSync(stateFile);
      expect(desktopStatAfter.mtimeMs).toBe(desktopStatBefore.mtimeMs);
      expect(desktopStatAfter.size).toBe(desktopStatBefore.size);
    } finally {
      scratch.remove();
    }
  });
});
