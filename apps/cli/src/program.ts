import { homedir } from "node:os";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { CONTRACT_ID } from "@todo/contract";
import { Console, Effect, Option, type Schema } from "effect";
import { Argument, CliError, CliOutput, Command, Flag } from "effect/cli";
import { booleanFlag, prepareArgv } from "./argv.ts";
import { parseCredentialSelectionFromArgv } from "./auth-recovery.ts";
import { resolveDefaultCliProfile } from "./cli-state.ts";
import {
  type CliWriter,
  type CommandHost,
  commandHost,
  remoteName,
  cliRoot as root,
} from "./command-context.ts";
import { commandNames } from "./command-names.ts";
import { completionScript, parseCompletionShell } from "./completion.ts";
import { configKey, readConfig, writeConfig } from "./config.ts";
import {
  readDesktopDraftHint,
  shouldEmitDesktopDraftHint,
} from "./desktop-draft-hint.ts";
import { diagnosticsCommands } from "./diagnostics-commands.ts";
import { extraCommandNames } from "./extra-command-names.ts";
import { parserMessage, renderFailure } from "./failure-output.ts";
import { firstRun } from "./first-run.ts";
import {
  asCliFailure,
  attachAuthRecovery,
  CliFailure,
  type Format,
  generatedAt,
  invalidArgs,
  printJson,
  terminalSafe,
  terminalSafeSgr,
} from "./output.ts";
import { readPassphrase } from "./passphrase.ts";
import { profileCommands } from "./profile-commands.ts";
import { initFailure } from "./profile-create.ts";
import { profilerCommand } from "./profiler-commands.ts";
import {
  ConfigResponse,
  InitResponse,
  manualPage,
  SchemaDocument,
  StatusResponse,
  schemaOutput,
  TextResponse,
  withGuide,
} from "./reference.ts";
import { remoteCommand } from "./remote-commands.ts";
import { refuseRemote } from "./remote-server.ts";
import { readRemotes } from "./remote-store.ts";
import { serverCommands } from "./server-commands.ts";
import { sessionCommands } from "./session-commands.ts";
import { snapshotCommands } from "./snapshot-commands.ts";
import { taskCommands } from "./task-commands.ts";
import { tokenCommand } from "./token-commands.ts";
import { cliTrace } from "./trace.ts";
import { unknownWriteHint } from "./unknown-write.ts";

const passwordNotice =
  "warning: --password is visible in shell history and process lists; prefer --password-stdin\n";
const onboarding =
  "# Human Onboarding\n\nPipe the passphrase to todo init --password-stdin, then to todo login --password-stdin. Add tasks and read their Version before editing.\n\nTip for humans: retry occ_conflict using the latest Version.\n";

function responders(write: CliWriter) {
  const response = <S extends Schema.ConstraintEncoder<unknown>>(
    format: Format,
    schema: S,
    value: S["Type"],
    text: string,
  ) => write(format === "json" ? printJson(schema, value) : text);

  const status = (format: Format, status: string) =>
    response(
      format,
      StatusResponse,
      { generated_at: generatedAt(), status },
      `${status}\n`,
    );
  const textResponse = (format: Format, text: string) =>
    response(format, TextResponse, { generated_at: generatedAt(), text }, text);

  return { response, status, textResponse };
}

/** Every command the program registers. A test walks this tree, so it is built apart from the run. */
export function cliCommandTree(host: CommandHost, directory: string) {
  const { trace, write } = host;
  const { response, status, textResponse } = responders(write);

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
        let supplied: string | undefined;
        const initialized = yield* Effect.tryPromise({
          try: async () => {
            if (passwordStdin && Option.isSome(password))
              throw invalidArgs("use either --password or --password-stdin");
            const visible = Option.getOrUndefined(password);
            if (visible) process.stderr.write(passwordNotice);
            const passphrase = passwordStdin ? readPassphrase() : visible;
            supplied = passphrase;
            const local = host.local(cfg);
            refuseRemote("todo init", local.remote);
            await local.connect();
            return local.initialize(
              {
                profile: cfg.profile,
                ...(passphrase && { passphrase }),
              },
              trace.request(),
            );
          },
          catch: (error) => initFailure(error, cfg.profile, supplied),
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
        ? write(printJson(SchemaDocument, value as never))
        : Effect.fail(
            invalidArgs("use todo schema <command> or todo schema --list"),
          );
    },
  ).pipe(withGuide("schema"));

  const completion = Command.make(
    "completion",
    { shell: Argument.String("shell").pipe(Argument.optional) },
    ({ shell }) =>
      Effect.gen(function* () {
        const cfg = yield* root;
        const target = yield* Effect.try({
          try: () => parseCompletionShell(Option.getOrUndefined(shell)),
          catch: asCliFailure,
        });
        yield* textResponse(cfg.format, completionScript(target));
      }),
  ).pipe(withGuide("completion"));

  const app = root.pipe(
    Command.withSubcommands([
      init,
      ...sessionCommands(host),
      tokenCommand(host),
      ...taskCommands(host),
      snapshotCommands(host),
      ...profileCommands(host, directory),
      ...diagnosticsCommands(host),
      profilerCommand(host),
      config,
      serverCommands(host, directory),
      remoteCommand(host, directory),
      manual,
      schema,
      completion,
    ]),
  );

  return app;
}

const BARE_GROUP_COMMANDS = new Set([
  "schema",
  "man",
  "completion",
  "config",
  "profile",
  "server",
  "snapshot",
  "profiler",
  "token",
  "review",
  "sync",
  "remote",
]);
/** Commands that never talk to a server of the user's choice. */
const LOCAL_COMMANDS =
  /^(?:schema|man|completion|config|server|remote|profile\.use)(?:\.|$)/u;
const KNOWN_COMMANDS = new Set([...commandNames, ...extraCommandNames]);

function withDefaultArgv(
  args: readonly string[],
  flag: "--profile" | "--remote",
  value: string,
): string[] {
  const dashDash = args.indexOf("--");
  if (dashDash < 0) return [...args, flag, value];
  return [...args.slice(0, dashDash), flag, value, ...args.slice(dashDash)];
}

export async function runCli(
  input: readonly string[],
  build: string,
  options?: { readonly home?: string },
) {
  const {
    args,
    command,
    format,
    help,
    hasExplicitProfile,
    namesServer,
    graphMermaid,
    direct,
    requireServer,
    humanHelp,
    noColor,
    readOnly,
    wizard,
    validate,
  } = prepareArgv(input);
  const trace = cliTrace(
    humanHelp || args.includes("--help") || args.includes("-h")
      ? undefined
      : command,
    build,
  );
  const finishCommand = trace.start("command");
  let result: "completed" | "refused" | "conflicted" | "failed" = "completed";
  const resolvedHome = options?.home ?? homedir();
  const directory = join(resolvedHome, ".todo");
  const version = `0.1.0 build=${build} contract=${CONTRACT_ID}`;

  const writeSanitized = (
    text: string,
    sanitize: (value: string) => string,
    stream: NodeJS.WriteStream = process.stdout,
    final = true,
  ) =>
    Effect.tryPromise({
      try: () => {
        const finish = trace.start("stdout");
        return new Promise<void>((resolve, reject) => {
          stream.write(sanitize(text), (error) => {
            if (
              error &&
              stream === process.stdout &&
              (error as NodeJS.ErrnoException).code === "EPIPE"
            ) {
              finish("completed");
              if (final) trace.end(result);
              resolve();
              return;
            }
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

  const write: CliWriter = (
    text: string,
    stream: NodeJS.WriteStream = process.stdout,
    final = true,
  ) => writeSanitized(text, terminalSafe, stream, final);

  const writeHelp = (text: string) => writeSanitized(text, terminalSafeSgr);

  const host = commandHost(directory, trace, write, graphMermaid, {
    home: resolvedHome,
    format,
  });
  /** Says where a change went. A JSON report has it as a field. */
  const sayWhereSaved = () => {
    const saved = host.savedOn?.();
    if (saved !== undefined && format !== "json")
      process.stderr.write(`Saved on ${saved}\n`);
  };

  const { textResponse } = responders(write);

  const app = cliCommandTree(host, directory);
  const canInjectDefaultProfile =
    !hasExplicitProfile &&
    !help &&
    !humanHelp &&
    args.length > 0 &&
    !(args.length === 1 && (args[0] === "--version" || args[0] === "-v")) &&
    command !== undefined &&
    command !== "profile.use" &&
    !BARE_GROUP_COMMANDS.has(command);
  let effectiveArgs = (() => {
    if (!canInjectDefaultProfile) return args;
    const defaultProfile = resolveDefaultCliProfile(directory);
    return defaultProfile === "default"
      ? args
      : withDefaultArgv(args, "--profile", defaultProfile);
  })();
  const asksForDefaultRemote =
    !namesServer && process.env.TODO_DB === undefined && !help && !humanHelp;
  const isWhole = command !== undefined && !BARE_GROUP_COMMANDS.has(command);
  const isKnown = command !== undefined && KNOWN_COMMANDS.has(command);
  const isLocal = command !== undefined && LOCAL_COMMANDS.test(command);
  const mayUseDefaultRemote = asksForDefaultRemote && isWhole && !isLocal;
  // The wizard asks for the command later, too late to send it to the default host.
  // An unrecognized word before --wizard also lands on the root wizard before Effect reports the unknown command.
  const wizardChoosesCommand =
    asksForDefaultRemote && wizard && (!isWhole || !isKnown) && !isLocal;

  try {
    validate();
    if (mayUseDefaultRemote || wizardChoosesCommand) {
      const { selected } = readRemotes(directory);
      if (selected !== null && wizardChoosesCommand)
        throw invalidArgs(
          `The wizard would use this computer, and your commands use ${selected}. Name the command, such as todo add --wizard, or add --remote local for this computer.`,
        );
      if (selected !== null)
        effectiveArgs = withDefaultArgv(effectiveArgs, "--remote", selected);
    }
    const run = (
      effect: Effect.Effect<void, unknown, BunServices.BunServices>,
    ) => Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));
    if (args.length === 1 && (args[0] === "--version" || args[0] === "-v"))
      await run(write(`todo ${version}\n`));
    else {
      if (!readOnly) firstRun(directory);
      if (direct || requireServer)
        process.stderr.write(
          `Notice: ${direct ? "--direct" : "--require-server"} is retained for compatibility. This command uses the Todo server.\n`,
        );
      if (humanHelp) await run(textResponse(format, onboarding));
      else {
        const cliCommand = Command.runWith(app, {
          version,
          renderErrors: false,
        })(effectiveArgs.length ? effectiveArgs : ["--help"]);
        const disableHelpColor =
          format === "json" ||
          noColor ||
          process.env.NO_COLOR !== undefined ||
          process.env.TERM === "dumb";
        const cliOutputLayer = CliOutput.layer(
          CliOutput.defaultFormatter({
            colors: disableHelpColor ? false : undefined,
          }),
        );
        const program = Effect.gen(function* () {
          const console = yield* Console.Console;
          const messages: string[] = [];
          yield* cliCommand.pipe(
            Effect.provide(cliOutputLayer),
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
            else yield* writeHelp(`${message}\n`);
          }
        });
        await run(program);
        if (
          shouldEmitDesktopDraftHint({
            command,
            format,
            help,
            humanHelp: Boolean(humanHelp),
            graphMermaid,
          }) &&
          // The desktop's drafts belong to the server on this computer.
          remoteName({
            remote: Option.fromUndefinedOr(
              parseCredentialSelectionFromArgv(effectiveArgs).remote,
            ),
          }) === undefined
        ) {
          const currentProfile = hasExplicitProfile
            ? parseCredentialSelectionFromArgv(args).profile
            : resolveDefaultCliProfile(directory);
          const hint = readDesktopDraftHint({
            home: resolvedHome,
            currentProfile,
          });
          if (hint) {
            process.stderr.write(terminalSafe(hint));
          }
        }
      }
    }
    sayWhereSaved();
    finishCommand("completed");
    return 0;
  } catch (error) {
    const selection = parseCredentialSelectionFromArgv(effectiveArgs);
    const failure = CliError.isCliError(error)
      ? invalidArgs(parserMessage(error, command))
      : attachAuthRecovery(asCliFailure(error), selection);
    result =
      failure.exitCode === 4
        ? "conflicted"
        : failure.exitCode === 2 || failure.exitCode === 3
          ? "refused"
          : "failed";
    const stream =
      failure.stream === "stderr"
        ? process.stderr
        : failure.stream === "stdout"
          ? process.stdout
          : format === "json"
            ? process.stdout
            : process.stderr;
    await Effect.runPromise(write(renderFailure(failure, format), stream));
    const hint =
      failure.code === "write_outcome_unknown"
        ? unknownWriteHint(command, selection)
        : undefined;
    if (hint) process.stderr.write(`hint: ${terminalSafe(hint)}\n`);
    sayWhereSaved();
    finishCommand(result);
    return failure.exitCode;
  } finally {
    await host.close?.();
  }
}
