import type { ManagedServerFiles, ManagedServerPorts } from "./ports.ts";

// What every host's real ports must do (P2 36eba94c): the CLI (Bun) and Electron's main process (Node) each write their own ports,
// as `unix-exchange.ts` is written twice, and both run these cases against a scratch folder, so the two cannot drift. No test
// framework and no `node:` import here: a host supplies the helpers that make files and listeners, and the check that fails.
export type ConformanceCheck = {
  equal(actual: unknown, expected: unknown, message: string): void;
  ok(value: unknown, message: string): void;
};

export type ConformanceHost = {
  /** An empty folder the test made under the user temp folder and removes itself. */
  readonly scratch: string;
  readonly files: ManagedServerFiles;
  readonly run: ManagedServerPorts["run"];
  readonly probe: ManagedServerPorts["probe"];
  readonly unique: ManagedServerPorts["unique"];
  readonly write: (path: string, text: string, mode: number) => Promise<void>;
  readonly read: (path: string) => Promise<string>;
  readonly modeOf: (path: string) => Promise<number>;
  readonly symlink: (target: string, path: string) => Promise<void>;
  /** A loopback listener on port 0; never a fixed port. */
  readonly listen: () => Promise<{
    readonly port: number;
    close(): Promise<void>;
  }>;
  /** A program that prints `{ argv, env }` as JSON on stdout (argv: the arguments after its own) and a note on stderr, exits with `--exit N` and sleeps for `--sleep MS`. */
  readonly echo: {
    readonly executable: string;
    readonly args: readonly string[];
  };
};

export type ConformanceCase = {
  readonly name: string;
  readonly run: () => Promise<void>;
};

const failure = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return undefined;
};

/** The cases take the host as a function, so a test can list their names before its scratch folder exists. */
export function conformanceCases(
  getHost: () => ConformanceHost,
  check: ConformanceCheck,
): readonly ConformanceCase[] {
  const tools = () => {
    const host = getHost();
    const path = (name: string) => `${host.scratch}/${name}`;
    const call = (
      args: readonly string[],
      env: Readonly<Record<string, string>>,
      timeoutMs = 10_000,
      signal = new AbortController().signal,
    ) =>
      host.run({
        executable: host.echo.executable,
        args: [...host.echo.args, ...args],
        env,
        timeoutMs,
        signal,
      });
    return { host, files: host.files, path, call };
  };

  return [
    {
      name: "lstat tells a file, a folder, a link and nothing apart, and does not follow a link",
      async run() {
        const { host, files, path } = tools();
        await host.write(path("file"), "text", 0o600);
        await files.mkdir(path("folder"), 0o700);
        await host.symlink(path("folder"), path("link"));
        check.equal(
          await files.lstat(path("file")),
          { file: true, symlink: false },
          "a file",
        );
        check.equal(
          await files.lstat(path("folder")),
          { file: false, symlink: false },
          "a folder",
        );
        check.equal(
          await files.lstat(path("link")),
          { file: false, symlink: true },
          "a link",
        );
        check.equal(await files.lstat(path("absent")), null, "nothing");
      },
    },
    {
      name: "realpath follows a link to what it names",
      async run() {
        const { host, files, path } = tools();
        await files.mkdir(path("real"), 0o700);
        await host.symlink(path("real"), path("alias"));
        check.equal(
          await files.realpath(path("alias")),
          path("real"),
          "the target",
        );
      },
    },
    {
      name: "mkdir makes the folder and its parents, with the mode",
      async run() {
        const { host, files, path } = tools();
        await files.mkdir(path("a/b/c"), 0o700);
        check.equal(
          await files.lstat(path("a/b")),
          { file: false, symlink: false },
          "the parent",
        );
        check.equal(
          await host.modeOf(path("a/b/c")),
          0o700,
          "the mode of the folder",
        );
      },
    },
    {
      name: "copy writes a new file with the content and the mode, and never over one that is there",
      async run() {
        const { host, files, path } = tools();
        await host.write(path("source"), "hello", 0o600);
        await files.copy(path("source"), path("copied"), 0o755);
        check.equal(await host.read(path("copied")), "hello", "the content");
        check.equal(await host.modeOf(path("copied")), 0o755, "the mode");
        const refused = await failure(() =>
          files.copy(path("source"), path("copied"), 0o644),
        );
        check.ok(
          refused !== undefined,
          "a second copy to the same name is refused",
        );
        check.equal(
          await host.read(path("copied")),
          "hello",
          "the file that was there is untouched",
        );
        check.equal(
          await host.modeOf(path("copied")),
          0o755,
          "and keeps its mode",
        );
      },
    },
    {
      name: "rename puts one file in the place of another, whole",
      async run() {
        const { host, files, path } = tools();
        await host.write(path("old"), "old", 0o600);
        await host.write(path("new"), "new", 0o600);
        await files.rename(path("new"), path("old"));
        check.equal(await host.read(path("old")), "new", "the new content");
        check.equal(
          await files.lstat(path("new")),
          null,
          "the name it came from is gone",
        );
      },
    },
    {
      name: "remove takes away one file by its exact path",
      async run() {
        const { host, files, path } = tools();
        await host.write(path("gone"), "x", 0o600);
        await host.write(path("kept"), "x", 0o600);
        await files.remove(path("gone"));
        check.equal(await files.lstat(path("gone")), null, "the file");
        check.equal(
          await files.lstat(path("kept")),
          { file: true, symlink: false },
          "its neighbour",
        );
      },
    },
    {
      name: "unique gives a different name each time, safe in a file name",
      async run() {
        const { host } = tools();
        const names = [host.unique(), host.unique(), host.unique()];
        check.equal(new Set(names).size, 3, "three different names");
        for (const name of names)
          check.ok(
            /^[A-Za-z0-9-]+$/u.test(name),
            `${name} is safe in a file name`,
          );
      },
    },
    {
      name: "run gives the program exactly the environment it is given, and the arguments in order",
      async run() {
        const { call } = tools();
        const env = {
          HOME: "/scratch/user-home",
          PATH: "/bin",
          TODO_LABEL: "kept",
        };
        const result = await call(["one", "two words"], env);
        check.equal(result.code, 0, "the exit code");
        const seen = JSON.parse(result.stdout) as {
          argv: string[];
          env: Record<string, string>;
        };
        check.equal(seen.argv, ["one", "two words"], "the arguments");
        // macOS may add this one key to any child; nothing else may be there.
        const { __CF_USER_TEXT_ENCODING: _added, ...own } = seen.env;
        check.equal(own, env, "the environment");
      },
    },
    {
      name: "run keeps standard output and standard error apart, and gives a failing exit code as an answer",
      async run() {
        const { call } = tools();
        const result = await call(["--exit", "3"], { PATH: "/bin" });
        check.equal(result.code, 3, "the exit code");
        check.equal(result.stderr, "note on stderr", "standard error");
        check.ok(result.stdout.startsWith("{"), "standard output");
      },
    },
    {
      name: "run starts the program in the program's own folder, not in the caller's",
      async run() {
        const { host } = tools();
        const result = await host.run({
          executable: "/bin/pwd",
          args: [],
          env: {},
          timeoutMs: 5000,
          signal: new AbortController().signal,
        });
        check.equal(result.stdout, "/bin\n", "the working folder");
      },
    },
    {
      name: "run rejects for a program that does not exist",
      async run() {
        const { host, path } = tools();
        const refused = await failure(() =>
          host.run({
            executable: path("absent-program"),
            args: [],
            env: {},
            timeoutMs: 5000,
            signal: new AbortController().signal,
          }),
        );
        check.ok(refused !== undefined, "no such program");
      },
    },
    {
      name: "run rejects when the time is up, and does not wait for the program",
      async run() {
        const { call } = tools();
        const started = Date.now();
        const refused = await failure(() =>
          call(["--sleep", "5000"], { PATH: "/bin" }, 300),
        );
        check.ok(
          refused?.includes("timed out") === true,
          `the reason says it timed out (${refused})`,
        );
        check.ok(
          Date.now() - started < 3000,
          "it did not wait for the program",
        );
      },
    },
    {
      name: "run rejects when its signal aborts, before or while the program runs",
      async run() {
        const { call } = tools();
        const early = new AbortController();
        early.abort();
        check.ok(
          (await failure(() =>
            call([], { PATH: "/bin" }, 5000, early.signal),
          )) !== undefined,
          "a signal already aborted",
        );
        const late = new AbortController();
        const pending = failure(() =>
          call(["--sleep", "5000"], { PATH: "/bin" }, 10_000, late.signal),
        );
        setTimeout(() => late.abort(), 100);
        check.ok(
          (await pending) !== undefined,
          "a signal aborted while it runs",
        );
      },
    },
    {
      name: "probe says occupied for a port with a listener and free for one with none",
      async run() {
        const { host } = tools();
        const listener = await host.listen();
        const signal = new AbortController().signal;
        check.equal(
          await host.probe(listener.port, signal),
          "occupied",
          "a listener",
        );
        await listener.close();
        check.equal(
          await host.probe(listener.port, signal),
          "free",
          "nothing listening",
        );
      },
    },
    {
      name: "probe rejects when its signal is already aborted",
      async run() {
        const { host } = tools();
        const listener = await host.listen();
        const controller = new AbortController();
        controller.abort();
        check.ok(
          (await failure(() =>
            host.probe(listener.port, controller.signal),
          )) !== undefined,
          "aborted",
        );
        await listener.close();
      },
    },
  ];
}
