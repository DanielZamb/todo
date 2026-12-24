import { Effect } from "effect";
import { Argument, Command } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import { selectionFromConfig } from "./auth-recovery.ts";
import {
  type CommandHost,
  cliRoot,
  remoteName,
  selectedSession,
} from "./command-context.ts";
import {
  asCliFailure,
  CliFailure,
  generatedAt,
  invalidArgs,
  printJson,
} from "./output.ts";
import {
  ProfileCreateResponse,
  profileCreateOutput,
  shellQuote,
} from "./profile-shape.ts";
import { withGuide } from "./reference.ts";
import { refuseRemote } from "./remote-server.ts";
import type { TaskSettings } from "./task-scope.ts";

/** The length the server allows (`inputLimits.name`), and the Electron dialog's. */
const maxProfileName = 200;
/** The lengths Owner setup allows: a passphrase outside them is refused for itself, not because an Owner exists. */
const ownerPassphrase = { min: 12, max: 1024 };

/** The name as it is stored; the same rules as the Electron dialog's `validateProfileName`. */
export function newProfileName(
  raw: string,
  existing: readonly { readonly name: string }[],
) {
  const name = raw.trim();
  if (name.length === 0) throw invalidArgs("Pass a Profile <name>.");
  if (name.length > maxProfileName)
    throw invalidArgs(
      `Profile names have at most ${maxProfileName} characters.`,
    );
  const same = existing.find(
    (profile) => profile.name.toLowerCase() === name.toLowerCase(),
  );
  if (same)
    throw new CliFailure(
      2,
      "profile_exists",
      `A Profile named ${JSON.stringify(same.name)} already exists; use --profile ${shellQuote(same.name)}`,
    );
  return name;
}

async function createProfile(
  host: CommandHost,
  cfg: TaskSettings,
  raw: string,
  dryRun: boolean,
) {
  newProfileName(raw, []);
  refuseRemote("todo profile create", remoteName(cfg));
  const local = host.local(cfg);
  const credential = selectedSession(local.database, cfg).read();
  const { client } = await local.connect();
  const scope = client.setScope({ credential, profile: null });
  const { body: session } = await scope.request(
    (api) => api.credentials.whoami(),
    host.trace.request(),
  );
  if (session.profile !== null)
    throw new CliFailure(
      3,
      "forbidden",
      "Creating a Profile requires an Owner Session; a Token belongs to one Profile. Run todo login.",
    );
  const list = () =>
    scope.request(
      (api) => api.reads.profiles({ query: {} }),
      host.trace.request(),
    );
  const name = newProfileName(raw, await list());
  if (dryRun) return { id: null, name };
  await local.initialize({ profile: name }, host.trace.request());
  const created = (await list()).find((profile) => profile.name === name);
  if (!created)
    throw new CliFailure(
      1,
      "invalid_response",
      "The Todo server did not list the new Profile. Run todo profile list.",
    );
  return { id: created.id, name };
}

/** `todo profile create <name>`: another Profile for an Owner who has signed in, the Electron Create Profile dialog. */
export const profileCreateCommand = (host: CommandHost) =>
  Command.make(
    "create",
    { name: Argument.String("name"), dryRun: booleanFlag("dry-run") },
    ({ name, dryRun }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const profile = yield* Effect.tryPromise({
          try: () => createProfile(host, cfg, name, dryRun),
          catch: (error) => asCliFailure(error, selectionFromConfig(cfg)),
        });
        yield* host.write(
          cfg.format === "json"
            ? printJson(ProfileCreateResponse, {
                generated_at: generatedAt(),
                profile,
                dry_run: dryRun,
              })
            : profileCreateOutput(profile, dryRun),
        );
      }),
  ).pipe(withGuide("profile create"));

/**
 * `init` sets the passphrase of a database without an Owner. Run again with one, it is refused as candidate 15 refuses
 * it; the message says which command the person wants instead.
 */
export function initFailure(
  error: unknown,
  profile: string,
  passphrase: string | undefined,
) {
  const failure = asCliFailure(error);
  const setsOwner =
    passphrase !== undefined &&
    passphrase.length >= ownerPassphrase.min &&
    passphrase.length <= ownerPassphrase.max;
  return failure.code === "auth_required" && setsOwner
    ? new CliFailure(
        failure.exitCode,
        failure.code,
        `This database already has an Owner. Sign in with todo login --profile ${shellQuote(profile)}, which also creates that Profile if it is missing; once signed in, todo profile create <name> creates another.`,
      )
    : failure;
}
