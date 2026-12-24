import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  ManagedServerOutput,
  ManagedServerStatus,
} from "@todo/contract/lifecycle";
import { engineSidecarName } from "@todo/store";
import { Effect, Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import type { LifecycleVerb } from "../src/command.ts";
import { lifecycleRefusalLine, Refused } from "../src/lifecycle/failure.ts";
import type { Launchctl } from "../src/lifecycle/launchctl.ts";
import { type LifecycleContext, runLifecycle } from "../src/lifecycle/run.ts";

// The verbs, their order of refusals and their input rules, on an INJECTED
// launchctl and a scratch HOME. The real launchctl is not reachable from here.
const label = "com.todo.server.t1";
const c15Label = "com.todo-cli.server";
const portMessage =
  "TODO_PORT must be a decimal port from 0 to 65535, excluding 4310 and 14310.";

function launchd() {
  const calls: string[][] = [];
  let loaded = false;
  const run: Launchctl = (args) => {
    calls.push([...args]);
    const [verb] = args;
    if (verb === "bootstrap") loaded = true;
    if (verb === "bootout") loaded = false;
    return Effect.succeed(
      verb === "print" && !loaded
        ? { code: 113, stdout: "", stderr: 'Could not find service "x"' }
        : { code: 0, stdout: "", stderr: "" },
    );
  };
  return { calls, run };
}

function setup(
  name: string,
  overrides: Partial<LifecycleContext> = {},
  scratch = "",
) {
  const home = join(scratch, name);
  mkdirSync(home, { recursive: true });
  const folder = join(home, "bin");
  mkdirSync(folder);
  const executable = join(folder, "todo-server");
  writeFileSync(executable, "program");
  writeFileSync(join(folder, engineSidecarName), "engine");
  const fake = launchd();
  const context: LifecycleContext = {
    platform: "darwin",
    uid: 501,
    env: { TODO_SERVICE_LABEL: label },
    home,
    run: fake.run,
    build: "test-build",
    contract: "test-contract",
    executable,
    compiled: true,
    ...overrides,
  };
  return { context, calls: fake.calls, home, executable };
}

const outcome = (verb: LifecycleVerb, context: LifecycleContext) =>
  Effect.runPromise(
    runLifecycle(verb, context).pipe(
      Effect.map((value) => ({ ok: true as const, value })),
      Effect.catch((error) =>
        Effect.succeed({ ok: false as const, message: error.message }),
      ),
    ),
  );

const outcomeError = (verb: LifecycleVerb, context: LifecycleContext) =>
  Effect.runPromise(
    runLifecycle(verb, context).pipe(
      Effect.map(() => null as unknown),
      Effect.catch((error) => Effect.succeed<unknown>(error)),
    ),
  );

const withScratch = async (run: (scratch: string) => Promise<void>) => {
  const scratch = createScratchDirectory("m67-run-");
  try {
    await run(scratch.path);
  } finally {
    scratch.remove();
  }
};

const verbs: LifecycleVerb[] = ["install", "uninstall", "status"];

// These read plists with plutil and check macOS paths. Windows has no managed server.
describe.skipIf(process.platform === "win32")(
  "the lifecycle verbs, in candidate 15's order",
  () => {
    it("refuse a label that is not the managed one before any file or launchctl access, every verb alike", async () => {
      await withScratch(async (scratch) => {
        for (const verb of verbs)
          for (const as of [c15Label, "com.todo.server.T", "x", ""]) {
            const one = setup(
              `label-${verb}-${as || "empty"}`,
              {
                env: { TODO_SERVICE_LABEL: as, TODO_DB: "/srv/todo/todo.db" },
              },
              scratch,
            );
            expect(await outcome(verb, one.context), `${verb} ${as}`).toEqual({
              ok: false,
              message: `Refusing to manage ${JSON.stringify(as)}: TODO_SERVICE_LABEL must be com.todo.server or com.todo.server.<suffix>`,
            });
            expect(one.calls).toEqual([]);
            expect(readdirSync(one.home)).toEqual(["bin"]);
          }
      });
    });

    it("check the platform, then the user, then the label", async () => {
      await withScratch(async (scratch) => {
        const bad = { TODO_SERVICE_LABEL: c15Label };
        const one = setup("order", { env: bad, platform: "linux" }, scratch);
        expect(await outcome("status", one.context)).toEqual({
          ok: false,
          message: "LaunchAgent lifecycle requires macOS",
        });
        const two = setup("order-uid", { env: bad, uid: undefined }, scratch);
        expect(await outcome("status", two.context)).toEqual({
          ok: false,
          message: "Cannot determine the current user",
        });
        expect(one.calls).toEqual([]);
        expect(two.calls).toEqual([]);
        const three = setup("relative-home", { home: "relative" }, scratch);
        expect(await outcome("status", three.context)).toEqual({
          ok: false,
          message: "HOME must be absolute",
        });
      });
    });

    it("report status and uninstall of a service that is not there, in the contract's shape and order", async () => {
      await withScratch(async (scratch) => {
        for (const verb of ["status", "uninstall"] as const) {
          const one = setup(`absent-${verb}`, {}, scratch);
          const result = await outcome(verb, one.context);
          if (!result.ok) throw new Error(result.message);
          expect(Object.keys(result.value)).toEqual([
            "build",
            "contract",
            "label",
            "path",
            "installed",
            "loaded",
            "configuration",
          ]);
          expect(result.value).toEqual({
            build: "test-build",
            contract: "test-contract",
            label,
            path: join(one.home, "Library", "LaunchAgents", `${label}.plist`),
            installed: false,
            loaded: false,
            configuration: null,
          });
          expect(
            Schema.decodeUnknownSync(ManagedServerStatus)(result.value),
          ).toEqual(result.value);
        }
      });
    });

    it("demand a database and a port for an install, in order, and the compiled binary last", async () => {
      await withScratch(async (scratch) => {
        const attempt = async (
          name: string,
          env: Record<string, string>,
          compiled = true,
        ) => {
          const one = setup(
            name,
            { env: { TODO_SERVICE_LABEL: label, ...env }, compiled },
            scratch,
          );
          const result = await outcome("install", one.context);
          return {
            result,
            calls: one.calls,
            written: existsSync(join(one.home, "Library")),
          };
        };
        const refused = (message: string) => ({
          result: { ok: false, message },
          calls: [],
          written: false,
        });
        expect(await attempt("no-db", {})).toEqual(
          refused("TODO_DB is required for install"),
        );
        // The port is read before the database is checked for being absolute.
        expect(
          await attempt("relative-bad-port", {
            TODO_DB: "todo.db",
            TODO_PORT: "x",
          }),
        ).toEqual(refused(portMessage));
        expect(await attempt("relative", { TODO_DB: "todo.db" })).toEqual(
          refused("TODO_DB must be absolute for install"),
        );
        for (const port of [
          "4310",
          "14310",
          "abc",
          "70000",
          "-1",
          "1.5",
          "",
          "004311x",
        ])
          expect(
            await attempt(`port-${port || "empty"}`, {
              TODO_DB: "/srv/todo/todo.db",
              TODO_PORT: port,
            }),
            port,
          ).toEqual(refused(portMessage));
        expect(
          await attempt(
            "not-compiled",
            { TODO_DB: "/srv/todo/todo.db" },
            false,
          ),
        ).toEqual(refused("Install requires the compiled todo-server binary"));
      });
    });

    it("install on the default port 4311, or on one that was asked for (0 asks the kernel), and report what it wrote", async () => {
      await withScratch(async (scratch) => {
        for (const [name, env, port] of [
          ["default", {}, 4311],
          ["named", { TODO_PORT: "4400" }, 4400],
          ["kernel", { TODO_PORT: "0" }, 0],
        ] as const) {
          const one = setup(
            name,
            {
              env: {
                TODO_SERVICE_LABEL: label,
                TODO_DB: "/srv/todo/todo.db",
                ...env,
              },
            },
            scratch,
          );
          const result = await outcome("install", one.context);
          if (!result.ok) throw new Error(result.message);
          expect(result.value).toEqual({
            build: "test-build",
            contract: "test-contract",
            label,
            path: join(one.home, "Library", "LaunchAgents", `${label}.plist`),
            installed: true,
            loaded: true,
            configuration: {
              executable: one.executable,
              database: "/srv/todo/todo.db",
              port,
            },
          });
          expect(
            Schema.decodeUnknownSync(ManagedServerStatus)(result.value),
          ).toEqual(result.value);
        }
      });
    });

    it("assigns typed refusal codes and one-line JSON stdout lines strictly to ownership refusals", async () => {
      const decodeOutput = Schema.decodeUnknownSync(ManagedServerOutput);
      expect(lifecycleRefusalLine(new Refused("plain"))).toBeNull();
      expect(lifecycleRefusalLine(new Error("plain"))).toBeNull();
      expect(lifecycleRefusalLine("not_managed_label")).toBeNull();
      expect(lifecycleRefusalLine(null)).toBeNull();

      await withScratch(async (scratch) => {
        for (const verb of verbs) {
          const badLabel = setup(
            `code-label-${verb}`,
            {
              env: {
                TODO_SERVICE_LABEL: c15Label,
                TODO_DB: "/srv/todo/todo.db",
              },
            },
            scratch,
          );
          const labelError = await outcomeError(verb, badLabel.context);
          expect(labelError).toBeInstanceOf(Refused);
          expect((labelError as Refused).code).toBe("not_managed_label");
          const labelLine = lifecycleRefusalLine(labelError);
          expect(labelLine).toBe('{"refused":"not_managed_label"}\n');
          expect(decodeOutput(JSON.parse(labelLine ?? ""))).toEqual({
            refused: "not_managed_label",
          });

          const foreignFile = setup(
            `code-foreign-file-${verb}`,
            {
              env: { TODO_SERVICE_LABEL: label, TODO_DB: "/srv/todo/todo.db" },
            },
            scratch,
          );
          const agentsDir = join(foreignFile.home, "Library", "LaunchAgents");
          mkdirSync(agentsDir, { recursive: true });
          const plist = join(agentsDir, `${label}.plist`);
          writeFileSync(plist, "foreign content", "utf8");
          const fileError = await outcomeError(verb, foreignFile.context);
          expect(fileError).toBeInstanceOf(Refused);
          expect((fileError as Refused).code).toBe("foreign_plist");
          const fileLine = lifecycleRefusalLine(fileError);
          expect(fileLine).toBe('{"refused":"foreign_plist"}\n');
          expect(decodeOutput(JSON.parse(fileLine ?? ""))).toEqual({
            refused: "foreign_plist",
          });
          expect(readFileSync(plist, "utf8")).toBe("foreign content");
          expect(foreignFile.calls).toEqual([]);

          const foreignDir = setup(
            `code-foreign-dir-${verb}`,
            {
              env: { TODO_SERVICE_LABEL: label, TODO_DB: "/srv/todo/todo.db" },
            },
            scratch,
          );
          const dirPlist = join(
            foreignDir.home,
            "Library",
            "LaunchAgents",
            `${label}.plist`,
          );
          mkdirSync(dirPlist, { recursive: true });
          const dirError = await outcomeError(verb, foreignDir.context);
          expect(dirError).toBeInstanceOf(Refused);
          expect((dirError as Refused).code).toBe("foreign_plist");
          expect(lifecycleRefusalLine(dirError)).toBe(
            '{"refused":"foreign_plist"}\n',
          );
          expect(foreignDir.calls).toEqual([]);
        }

        const linux = setup("uncoded-linux", { platform: "linux" }, scratch);
        expect(
          lifecycleRefusalLine(await outcomeError("status", linux.context)),
        ).toBeNull();
        const noUid = setup("uncoded-uid", { uid: undefined }, scratch);
        expect(
          lifecycleRefusalLine(await outcomeError("status", noUid.context)),
        ).toBeNull();
        const relHome = setup("uncoded-home", { home: "relative" }, scratch);
        expect(
          lifecycleRefusalLine(await outcomeError("status", relHome.context)),
        ).toBeNull();
        const missingDb = setup("uncoded-db", {}, scratch);
        expect(
          lifecycleRefusalLine(
            await outcomeError("install", missingDb.context),
          ),
        ).toBeNull();
        const relDb = setup(
          "uncoded-reldb",
          { env: { TODO_SERVICE_LABEL: label, TODO_DB: "relative.db" } },
          scratch,
        );
        expect(
          lifecycleRefusalLine(await outcomeError("install", relDb.context)),
        ).toBeNull();
        const badPort = setup(
          "uncoded-port",
          {
            env: {
              TODO_SERVICE_LABEL: label,
              TODO_DB: "/srv/todo/todo.db",
              TODO_PORT: "14310",
            },
          },
          scratch,
        );
        expect(
          lifecycleRefusalLine(await outcomeError("install", badPort.context)),
        ).toBeNull();
        const notCompiled = setup(
          "uncoded-uncompiled",
          {
            env: { TODO_SERVICE_LABEL: label, TODO_DB: "/srv/todo/todo.db" },
            compiled: false,
          },
          scratch,
        );
        expect(
          lifecycleRefusalLine(
            await outcomeError("install", notCompiled.context),
          ),
        ).toBeNull();
      });
    });
  },
);
