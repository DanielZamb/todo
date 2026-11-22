import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { CONTRACT_ID } from "@todo/contract";
import { Console, Effect, Option, Schema } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";
import { booleanFlag, prepareArgv } from "./argv.ts";
import { commandHost, cliRoot as root } from "./command-context.ts";
import { configKey, readConfig, writeConfig } from "./config.ts";
import {
  asCliFailure,
  CliFailure,
  type Format,
  generatedAt,
  invalidArgs,
  json,
  renderFailure,
  terminalSafe,
} from "./output.ts";
import { readPassphrase } from "./passphrase.ts";
import { planningCommands } from "./planning-commands.ts";
import {
  ConfigResponse,
  InitResponse,
  manualPage,
  StatusResponse,
  schemaOutput,
  TextResponse,
  withGuide,
} from "./reference.ts";
import { sessionCommands } from "./session-commands.ts";
import { taskReads } from "./task-reads.ts";
import { taskRevert } from "./task-revert.ts";
import { taskTransfers } from "./task-transfer.ts";
import { taskWrites } from "./task-writes.ts";
import { cliTrace } from "./trace.ts";

const firstRunNotice =
  "Notice: This CLI is optimized for agents and strict consistency. Human? run `todo --help-human-flag` for guided onboarding.\n";
const passwordNotice =
  "warning: --password is visible in shell history and process lists; prefer --password-stdin\n";
const onboarding =
  "# Human Onboarding\n\nPipe the passphrase to todo init --password-stdin, then to todo login --password-stdin. Add tasks and read their Version before editing.\n\nTip for humans: retry occ_conflict using the latest Version.\n";

function firstRun(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  try {
    writeFileSync(
      join(directory, ".first_run_disclaimer_seen"),
      generatedAt(),
      {
        flag: "wx",
        mode: 0o600,
      },
    );
    process.stderr.write(firstRunNotice);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST"))
      throw error;
  }
}

export async function runCli(input: readonly string[], build: string) {
  const { args, command, format, direct, requireServer, humanHelp, validate } =
    prepareArgv(input);
  const trace = cliTrace(
    humanHelp || args.includes("--help") || args.includes("-h")
      ? undefined
      : command,
    build,
  );
  const finishCommand = trace.start("command");
  let result: "completed" | "refused" | "conflicted" | "failed" = "completed";
  const directory = join(homedir(), ".todo");
  const version = `0.1.0 build=${build} contract=${CONTRACT_ID}`;

  const write = (
    text: string,
    stream: NodeJS.WriteStream = process.stdout,
    final = true,
  ) =>
    Effect.tryPromise({
      try: () => {
        const finish = trace.start("stdout");
        return new Promise<void>((resolve, reject) => {
          stream.write(terminalSafe(text), (error) => {
            finish(error ? "failed" : "completed");
            if (error) {
              if (final) trace.end("failed");
              reject(error);
            } else {
              if (final) {
                if (stream === process.stdout) trace.drained(result);
                else trace.end(result);
              }
              resolve();
            }
          });
        });
      },
      catch: asCliFailure,
    });

  const host = commandHost(directory, trace, write);

  const response = <S extends Schema.ConstraintEncoder<unknown>>(
    format: Format,
    schema: S,
    value: S["Type"],
    text: string,
  ) => write(format === "json" ? json(Schema.encodeSync(schema)(value)) : text);

  const status = (format: Format, status: string) =>
    response(
      format,
      StatusResponse,
      { generated_at: generatedAt(), status },
      `${status}\n`,
    );
  const textResponse = (format: Format, text: string) =>
    response(format, TextResponse, { generated_at: generatedAt(), text }, text);

  const init = Command.make(
    "init",
    {
      username: Flag.String("username").pipe(Flag.optional),
      password: Flag.String("password").pipe(Flag.optional),
      passwordStdin: booleanFlag("password-stdin"),
    },
    ({ password, passwordStdin }) =>
      Effect.gen(function* () {
        const cfg = yield* root;
        const initialized = yield* Effect.tryPromise({
          try: async () => {
            if (passwordStdin && Option.isSome(password))
              throw invalidArgs("use either --password or --password-stdin");
            const supplied = Option.getOrUndefined(password);
            if (supplied) process.stderr.write(passwordNotice);
            const passphrase = passwordStdin ? readPassphrase() : supplied;
            const local = host.local(cfg);
            await local.connect();
            return local.initialize(
              {
                profile: cfg.profile,
                ...(passphrase && { passphrase }),
              },
              trace.request(),
            );
          },
          catch: asCliFailure,
        });
        const { operation_position } = initialized;
        yield* response(
          cfg.format,
          InitResponse,
          {
            generated_at: generatedAt(),
            status: "initialized",
            ...(operation_position && { operation_position }),
          },
          "initialized\n",
        );
      }),
  ).pipe(withGuide("init"));

  const read = (key?: string) =>
    Effect.gen(function* () {
      const cfg = yield* root;
      const field = key === undefined ? undefined : configKey(key);
      const config = readConfig(directory);
      const text = field
        ? `${config[field] ?? ""}\n`
        : `db.path=${config.db_path || "(unset)"}\nwrite-mode=${config.write_mode}\n`;
      yield* response(
        cfg.format,
        ConfigResponse,
        { generated_at: generatedAt(), config },
        text,
      );
    });

  const config = Command.make("config").pipe(
    withGuide("config"),
    Command.withSubcommands([
      Command.make("show", {}, () => read()).pipe(withGuide("config show")),
      Command.make("get", { key: Argument.String("key") }, ({ key }) =>
        read(key),
      ).pipe(withGuide("config get")),
      Command.make(
        "set",
        { key: Argument.String("key"), value: Argument.String("value") },
        ({ key, value }) =>
          Effect.gen(function* () {
            const cfg = yield* root;
            writeConfig(directory, key, value);
            yield* status(cfg.format, "ok");
          }),
      ).pipe(withGuide("config set")),
    ]),
  );

  const manual = Command.make(
    "man",
    { command: Argument.String("command").pipe(Argument.withDefault("index")) },
    ({ command }) =>
      Effect.gen(function* () {
        const cfg = yield* root;
        const page = manualPage(command);
        if (page === undefined)
          return yield* Effect.fail(
            new CliFailure(3, "not_found", "manual page not found"),
          );
        yield* textResponse(cfg.format, page);
      }),
  ).pipe(withGuide("man"));

  const schema = Command.make(
    "schema",
    {
      command: Argument.String("command").pipe(Argument.withDefault("")),
      list: booleanFlag("list"),
    },
    ({ command, list }) => {
      const value = schemaOutput(command, list);
      return value
        ? write(json(value))
        : Effect.fail(
            invalidArgs("use todo schema <command> or todo schema --list"),
          );
    },
  ).pipe(withGuide("schema"));

  const app = root.pipe(
    Command.withSubcommands([
      init,
      ...sessionCommands(host),
      ...taskWrites(host),
      ...taskTransfers(host),
      taskRevert(host),
      ...taskReads(host),
      ...planningCommands(host),
      config,
      manual,
      schema,
    ]),
  );

  try {
    validate();
    const run = (
      effect: Effect.Effect<void, unknown, BunServices.BunServices>,
    ) => Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));
    if (args.length === 1 && (args[0] === "--version" || args[0] === "-v"))
      await run(write(`todo ${version}\n`));
    else {
      firstRun(directory);
      if (direct || requireServer)
        process.stderr.write(
          `Notice: ${direct ? "--direct" : "--require-server"} is retained for compatibility. This command uses the Todo server.\n`,
        );
      if (humanHelp) await run(textResponse(format, onboarding));
      else {
        const command = Command.runWith(app, { version, renderErrors: false })(
          args.length ? args : ["--help"],
        );
        const program = Effect.gen(function* () {
          const console = yield* Console.Console;
          const messages: string[] = [];
          yield* command.pipe(
            Effect.provideService(Console.Console, {
              ...console,
              log: (...values: readonly unknown[]) => {
                messages.push(values.map(String).join(" "));
              },
            }),
          );
          if (messages.length) {
            const message = messages.join("\n");
            if (format === "json") yield* textResponse(format, message);
            else yield* write(`${message}\n`);
          }
        });
        await run(program);
      }
    }
    finishCommand("completed");
    return 0;
  } catch (error) {
    const failure = CliError.isCliError(error)
      ? invalidArgs(
          error._tag === "ShowHelp"
            ? error.errors.map(({ message }) => message).join("; ") ||
                "a subcommand is required; run todo --help"
            : String(error),
        )
      : asCliFailure(error);
    result =
      failure.exitCode === 4
        ? "conflicted"
        : failure.exitCode === 2 || failure.exitCode === 3
          ? "refused"
          : "failed";
    await Effect.runPromise(
      write(
        renderFailure(failure, format),
        format === "json" ? process.stdout : process.stderr,
      ),
    );
    finishCommand(result);
    return failure.exitCode;
  }
}
