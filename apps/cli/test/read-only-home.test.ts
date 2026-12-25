import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

// P1 f9e70b82. A read-only call writes nothing to HOME (L3, decisions.md 2026-11-22 04:06): no directory, no
// first-run marker, no notice. Run on the compiled CLI under the section 5 profile, each call with its own
// fresh HOME and a minimal environment. No call here reaches a server: a CLI under a scratch HOME defaults to
// port 4310, the owner's live one, so the control is `config set`, which needs none.

const cli = process.env.TODO_CLI_TEST_BINARY ?? "";
const notice =
  "Notice: This CLI is optimized for agents and strict consistency. Human? run `todo --help-human-flag` for guided onboarding.\n";
const onboarding =
  "# Human Onboarding\n\nPipe the passphrase to todo init --password-stdin, then to todo login --password-stdin. Add tasks and read their Version before editing.\n\nTip for humans: retry occ_conflict using the latest Version.\n";

type Place = {
  readonly home: string;
  readonly cwd: string;
  readonly tmp: string;
};

// Every entry under `directory`: kind, mode, size, modification time and the bytes of a file, so a rewrite
// of the same bytes still shows. An empty directory lists as [].
function snapshot(directory: string, base = directory): string[] {
  return readdirSync(directory)
    .sort()
    .flatMap((name) => {
      const path = join(directory, name);
      const info = statSync(path);
      const mode = (info.mode & 0o777).toString(8);
      const at = path.slice(base.length + 1);
      if (info.isDirectory())
        return [`${at} dir ${mode}`, ...snapshot(path, base)];
      return [
        `${at} file ${mode} ${info.size} ${info.mtimeMs} ${readFileSync(path, "utf8")}`,
      ];
    });
}

const start = (text: string) => (stdout: string) =>
  expect(stdout.slice(0, text.length)).toBe(text);
const exact = (text: string) => (stdout: string) => expect(stdout).toBe(text);
const json =
  (check: (value: Record<string, unknown>) => void) => (stdout: string) =>
    check(JSON.parse(stdout) as Record<string, unknown>);
const version = (stdout: string) =>
  expect(stdout).toMatch(/^todo 0\.1\.0 build=\S+ contract=[0-9a-f]{64}\n$/u);
const help = (purpose: string) =>
  start(`DESCRIPTION\n  Purpose:\n${purpose}\n\nDefaults and flags:\n`);

// The read-only set of apps/cli/src/argv.ts, one argv per way into it, with what each prints.
const readOnly: ReadonlyArray<{
  readonly argv: readonly string[];
  readonly prints: (stdout: string) => void;
}> = [
  { argv: [], prints: help("Manage Tasks in a Profile.") },
  { argv: ["--help"], prints: help("Manage Tasks in a Profile.") },
  { argv: ["-h"], prints: help("Manage Tasks in a Profile.") },
  { argv: ["help"], prints: help("Manage Tasks in a Profile.") },
  {
    argv: ["help", "list"],
    prints: help(
      "List visible Tasks in the selected Profile. Filters combine.",
    ),
  },
  {
    argv: ["list", "--help"],
    prints: help(
      "List visible Tasks in the selected Profile. Filters combine.",
    ),
  },
  {
    argv: ["add", "-h"],
    prints: help(
      "Create a Task in the selected Profile. Literal words form the title.",
    ),
  },
  {
    argv: ["review", "daily", "--help"],
    prints: help("Review open Tasks for the current Planning day."),
  },
  {
    argv: ["init", "--help"],
    prints: help(
      "Initialize the database and selected Profile. Optionally configure the single owner's passphrase. A passphrase is accepted once: when the database already has an Owner, use todo login to sign in and todo profile create to add another Profile.",
    ),
  },
  {
    argv: ["config", "set", "--help"],
    prints: help("Set a CLI setting."),
  },
  { argv: ["--version"], prints: version },
  { argv: ["-v"], prints: version },
  { argv: ["--help-human-flag"], prints: exact(onboarding) },
  { argv: ["list", "--help-human-flag"], prints: exact(onboarding) },
  {
    argv: ["schema", "--list"],
    prints: json(({ commands }) => {
      expect(commands).toContain("add");
      expect(commands).toContain("config show");
    }),
  },
  {
    argv: ["schema", "add"],
    prints: json((schema) =>
      expect(schema.$schema).toBe(
        "https://json-schema.org/draft/2020-12/schema",
      ),
    ),
  },
  {
    argv: ["man"],
    prints: start(
      "# Todo CLI Manual\n\nAvailable manual pages:\n- todo man init\n",
    ),
  },
  {
    argv: ["man", "list"],
    prints: start("# todo man list\n\n## Synopsis\n\ntodo list [filters]\n"),
  },
  {
    argv: ["config", "show"],
    prints: exact("db.path=(unset)\nwrite-mode=automatic\n"),
  },
  { argv: ["config", "get", "db.path"], prints: exact("\n") },
  { argv: ["config", "get", "write-mode"], prints: exact("automatic\n") },
  {
    argv: ["config", "show", "--format", "json"],
    prints: json(({ config }) =>
      expect(config).toEqual({ db_path: null, write_mode: "automatic" }),
    ),
  },
  {
    argv: ["remote", "--help"],
    prints: help(
      "Use a Todo server on another computer over a LAN address, Tailscale Serve or both.",
    ),
  },
  {
    argv: ["remote", "add", "--help"],
    prints: help(
      "Store a remote host under a name, with its addresses in order of priority. Nothing is sent to the host yet.",
    ),
  },
  {
    argv: ["remote", "list"],
    prints: exact(
      "No remote hosts. Add one with todo remote add <name> <address>.\n",
    ),
  },
  {
    argv: ["remote", "list", "--format", "json"],
    prints: json(({ selected, remotes }) =>
      expect({ selected, remotes }).toEqual({ selected: null, remotes: [] }),
    ),
  },
];

// P3 2c48a8d1: command-less and parent-only group calls exit 2 without creating `.todo` or printing the notice.
const commandlessRefusals: ReadonlyArray<{
  readonly argv: readonly string[];
  readonly format: "json" | "md";
  readonly message: string;
}> = [
  {
    argv: ["config"],
    format: "md",
    message: "a subcommand is required; run todo --help",
  },
  {
    argv: ["profile"],
    format: "md",
    message: "a subcommand is required; run todo --help",
  },
  {
    argv: ["server"],
    format: "md",
    message: "a subcommand is required; run todo --help",
  },
  {
    argv: ["remote"],
    format: "md",
    message: "a subcommand is required; run todo --help",
  },
  {
    argv: ["remote", "route"],
    format: "md",
    message: "a subcommand is required; run todo --help",
  },
  {
    argv: ["remote", "status"],
    format: "md",
    message:
      "No remote host is stored yet. Add one with todo remote add <name> <address>.",
  },
  {
    argv: ["--format", "json"],
    format: "json",
    message: "a subcommand is required; run todo --help",
  },
  {
    argv: ["--no-color"],
    format: "md",
    message: "a subcommand is required; run todo --help",
  },
  {
    argv: ["--profile", "work"],
    format: "md",
    message: "a subcommand is required; run todo --help",
  },
  {
    argv: ["--unknown-flag"],
    format: "md",
    message: "Unrecognized flag: --unknown-flag in command todo",
  },
];

describe.skipIf(!cli)(
  "packaged CLI: read-only calls write nothing to HOME",
  () => {
    let scratch: ReturnType<typeof createScratchDirectory>;
    let places = 0;

    beforeAll(() => {
      scratch = createScratchDirectory("todo-read-only-");
    });

    afterAll(() => {
      scratch?.remove();
    });

    // A fresh HOME, working directory and TMPDIR, all empty and apart from each other.
    function fresh(): Place {
      const root = join(scratch.path, `place-${places++}`);
      const place = {
        home: join(root, "home"),
        cwd: join(root, "cwd"),
        tmp: join(root, "tmp"),
      };
      for (const directory of Object.values(place))
        mkdirSync(directory, { recursive: true, mode: 0o700 });
      return place;
    }

    function invoke(place: Place, argv: readonly string[]) {
      const result = spawnSync(cli, [...argv], {
        cwd: place.cwd,
        encoding: "utf8",
        timeout: 30_000,
        env: {
          HOME: place.home,
          USERPROFILE: place.home,
          TMPDIR: place.tmp,
          PATH: process.env.PATH ?? "",
        },
      });
      expect(result.error).toBeUndefined();
      expect(result.signal).toBeNull();
      return {
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
      };
    }

    for (const { argv, prints } of readOnly) {
      it(`todo ${argv.join(" ")}: prints its text and leaves an empty HOME empty`, () => {
        const place = fresh();
        const result = invoke(place, argv);
        expect({ status: result.status, stderr: result.stderr }).toEqual({
          status: 0,
          stderr: "",
        });
        prints(result.stdout);
        expect({
          home: snapshot(place.home),
          cwd: snapshot(place.cwd),
          tmp: snapshot(place.tmp),
        }).toEqual({ home: [], cwd: [], tmp: [] });
      }, 35_000);
    }

    for (const { argv, format, message } of commandlessRefusals) {
      it(`todo ${argv.join(" ")}: exits 2 without writing HOME or printing first-run notice`, () => {
        const place = fresh();
        const result = invoke(place, argv);
        expect(result.status).toBe(2);
        expect(result.stderr).not.toContain(notice);
        if (format === "json") {
          expect(result.stderr).toBe("");
          expect(JSON.parse(result.stdout)).toMatchObject({
            code: "invalid_args",
            message,
            exit_code: 2,
          });
        } else {
          expect(result.stdout).toBe("");
          expect(result.stderr).toContain("- code: invalid_args");
          expect(result.stderr).toContain(`- message: ${message}`);
        }
        expect({
          home: snapshot(place.home),
          cwd: snapshot(place.cwd),
          tmp: snapshot(place.tmp),
        }).toEqual({ home: [], cwd: [], tmp: [] });
      }, 35_000);
    }

    it("shows the notice and writes the marker once, for the first command that is not read-only", () => {
      const place = fresh();
      // A read-only call first does not use the notice up.
      expect(invoke(place, ["--help"]).stderr).toBe("");
      expect(snapshot(place.home)).toEqual([]);

      const first = invoke(place, ["config", "set", "write-mode", "direct"]);
      expect(first).toEqual({ status: 0, stdout: "ok\n", stderr: notice });
      const entries = snapshot(place.home);
      expect(
        entries.map((entry) => entry.split(" ").slice(0, 3).join(" ")),
      ).toEqual([
        ".todo dir 700",
        ".todo/.first_run_disclaimer_seen file 600",
        ".todo/config.json file 600",
      ]);
      expect(entries[2]?.endsWith(' {"write_mode":"direct"}')).toBe(true);
      expect(
        readFileSync(
          join(place.home, ".todo", ".first_run_disclaimer_seen"),
          "utf8",
        ),
      ).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u);

      // The second one shows nothing, and the marker keeps its bytes and its time.
      const marker = entries[1];
      const second = invoke(place, [
        "config",
        "set",
        "write-mode",
        "automatic",
      ]);
      expect(second).toEqual({ status: 0, stdout: "ok\n", stderr: "" });
      expect(snapshot(place.home)[1]).toBe(marker);
    });

    it("changes nothing in a HOME that already holds the marker and a config, mtimes included", () => {
      const place = fresh();
      expect(
        invoke(place, ["config", "set", "write-mode", "server"]).stderr,
      ).toBe(notice);
      const before = snapshot(place.home);
      expect(before.length).toBe(3);
      for (const { argv } of readOnly) {
        const result = invoke(place, argv);
        expect(
          { argv, status: result.status, stderr: result.stderr },
          argv.join(" "),
        ).toEqual({ argv, status: 0, stderr: "" });
        expect(snapshot(place.home), argv.join(" ")).toEqual(before);
      }
      // Reading is not skipped: the stored setting is what the read-only calls print.
      expect(invoke(place, ["config", "show"]).stdout).toBe(
        "db.path=(unset)\nwrite-mode=server\n",
      );
      expect(invoke(place, ["config", "get", "write-mode"]).stdout).toBe(
        "server\n",
      );
      for (const { argv, format, message } of commandlessRefusals) {
        const result = invoke(place, argv);
        expect(result.status, argv.join(" ")).toBe(2);
        expect(result.stderr).not.toContain(notice);
        if (format === "json") {
          expect(result.stderr).toBe("");
          expect(JSON.parse(result.stdout).message).toBe(message);
        } else {
          expect(result.stdout).toBe("");
          expect(result.stderr).toContain(message);
        }
        expect(snapshot(place.home), argv.join(" ")).toEqual(before);
      }
      expect(snapshot(place.home)).toEqual(before);
    }, 60_000);

    it("treats what follows `--` as a value, so that call is not read-only and writes the marker", () => {
      const place = fresh();
      const result = invoke(place, [
        "config",
        "set",
        "db.path",
        "--",
        "--help",
      ]);
      expect(result).toEqual({ status: 0, stdout: "ok\n", stderr: notice });
      expect(
        snapshot(place.home).map((entry) =>
          entry.split(" ").slice(0, 3).join(" "),
        ),
      ).toEqual([
        ".todo dir 700",
        ".todo/.first_run_disclaimer_seen file 600",
        ".todo/config.json file 600",
      ]);
      expect(invoke(place, ["config", "get", "db.path"]).stdout).toBe(
        "--help\n",
      );
    });
  },
);
