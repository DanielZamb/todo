import {
  LookupMatch,
  ProfileDeletionReport,
  ProfileSummary,
  TaskFilters,
} from "@todo/contract";
import { Schema } from "effect";
import { freezeShape } from "./freeze-shape.ts";
import type { Format } from "./output.ts";

// Candidate 15's discovery and Profile shapes, text formatters, and guides (`d9a9ef9a:apps/cli/src/discovery.ts`,
// `packages/domain/src/discovery.ts`, `packages/domain/src/profile-commands.ts`, `packages/domain/src/client-reads.ts`,
// and `apps/cli/src/help.ts`). Every response struct is frozen to candidate 15's key lists in its order so a field the
// contract gains never leaks to CLI output.

/** Candidate 15's key lists for `profile list`, `profile delete`, and `lookup`, in order. */
// biome-ignore format: one key list per line
export const profileKeys: readonly (readonly string[])[] = [
  ["id", "name", "created_at", "updated_at", "open_task_count", "inbox_task_count", "visible_task_count", "projects"],
  ["operation_position", "generated_at", "profile", "dry_run", "tasks_affected", "sessions_revoked", "access_tokens_revoked"],
  ["id", "name", "created_at", "updated_at"],
  ["id", "name"],
  ["profile", "task_id", "title", "project"],
  ["generation", "seq"],
];

export const TaskIdPrefix15 = TaskFilters.fields.prefix.schema;
export const LookupQuery15 = Schema.Struct({ prefix: TaskIdPrefix15 });

export const profileSummary15 = <S extends Schema.Constraint>(source: S): S =>
  freezeShape(source, profileKeys);
export const lookupMatch15 = <S extends Schema.Constraint>(source: S): S =>
  freezeShape(source, profileKeys);
export const profile15 = <S extends Schema.Constraint>(source: S): S =>
  freezeShape(source, profileKeys);
export const profileDeletionReport15 = <S extends Schema.Constraint>(
  source: S,
): S => freezeShape(source, profileKeys);

export const ProfileSummary15 = profileSummary15(ProfileSummary);
export const LookupMatch15 = lookupMatch15(LookupMatch);
export const Profile15 = profile15(ProfileDeletionReport.fields.profile);
export const ProfileDeletionReport15 = profileDeletionReport15(
  ProfileDeletionReport,
);

export const lookupResponse15 = <S extends Schema.Constraint>(match: S) =>
  Schema.Struct({
    generated_at: Schema.String,
    prefix: TaskIdPrefix15,
    matches: Schema.Array(lookupMatch15(match)),
  });

export const profileListResponse15 = <S extends Schema.Constraint>(
  summary: S,
) =>
  Schema.Struct({
    generated_at: Schema.String,
    profiles: Schema.Array(profileSummary15(summary)),
  });

export const LookupResponse15 = lookupResponse15(LookupMatch);
export const ProfileListResponse15 = profileListResponse15(ProfileSummary);

/** `todo profile create`: the new Profile, with no id yet in a dry run. */
export const ProfileCreateResponse = Schema.Struct({
  generated_at: Schema.String,
  profile: Schema.Struct({
    id: Schema.NullOr(Schema.String),
    name: Schema.String,
  }),
  dry_run: Schema.Boolean,
});

export const ProfileUseResponse = Schema.Struct({
  generated_at: Schema.String,
  active_profile: Schema.NullOr(Schema.String),
  effective_profile: Schema.String,
  cleared: Schema.Boolean,
});

export const shellQuote = (value: string) =>
  /^[a-zA-Z0-9_./:-]+$/u.test(value)
    ? value
    : `'${value.replaceAll("'", "'\\''")}'`;

export const shellFlag = (flag: string, value: string) =>
  `${flag}${value.startsWith("-") ? "=" : " "}${shellQuote(value)}`;

export const directoryOutput = (
  profiles: readonly (typeof ProfileSummary15.Type)[],
) =>
  `${profiles
    .map(
      (profile) =>
        `## ${profile.name} (${profile.id})\n\n${
          profile.projects?.length
            ? profile.projects
                .map((project) => `- ${project.name} (${project.id})`)
                .join("\n")
            : "No Projects"
        }`,
    )
    .join("\n\n")}\n`;

export const profileListOutput = (
  profiles: readonly (typeof ProfileSummary15.Type)[],
  projects: boolean,
) =>
  projects
    ? directoryOutput(profiles)
    : `${profiles
        .map((p) => `- ${p.name} (${p.visible_task_count ?? 0} Tasks)`)
        .join("\n")}\n`;

export const lookupOutput = (
  matches: readonly (typeof LookupMatch15.Type)[],
  format: Format,
  /** Undefined when the credential is a token of the whole remote host. */
  credentialProfile: string | undefined,
  remote?: string,
) => {
  if (!matches.length) return "No matches\n";
  const rows = matches.map((match) => {
    const credentialFlag =
      credentialProfile === undefined || credentialProfile === match.profile.id
        ? ""
        : ` ${shellFlag("--credential-profile", credentialProfile)}`;
    const remoteFlag =
      remote === undefined ? "" : ` ${shellFlag("--remote", remote)}`;
    const flags = `${shellFlag("--profile", match.profile.id)}${credentialFlag}${remoteFlag}`;
    const command = match.task_id.startsWith("-")
      ? `todo show ${flags} -- ${shellQuote(match.task_id)}`
      : `todo show ${shellQuote(match.task_id)} ${flags}`;
    const values = [
      match.profile.name,
      match.profile.id,
      match.task_id,
      match.title,
      match.project ?? "No Project",
      command,
    ];
    return format === "table" ? values.join("\t") : values.join(" | ");
  });
  return `${
    format === "table"
      ? "Profile\tProfile id\tTask id\tTitle\tProject\tShow\n"
      : ""
  }${rows.join("\n")}\n`;
};

export const profileDeleteOutput = (
  report: typeof ProfileDeletionReport15.Type,
  dryRun: boolean,
) =>
  `${dryRun ? "Would delete" : "Deleted"} Profile "${report.profile.name}"; ${report.tasks_affected} Tasks; ${report.access_tokens_revoked} Access Tokens revoked\n`;

export const profileCreateOutput = (
  { id, name }: { readonly id: string | null; readonly name: string },
  dryRun: boolean,
) =>
  dryRun
    ? `Would create Profile ${JSON.stringify(name)}\n`
    : `Created Profile ${JSON.stringify(name)} (${id})\n`;

export const profileUseOutput = (res: {
  readonly active_profile: string | null;
  readonly effective_profile: string;
  readonly cleared: boolean;
}) =>
  res.cleared
    ? `Active Profile cleared (default: ${JSON.stringify(res.effective_profile)})\n`
    : `Active Profile set to ${JSON.stringify(res.active_profile)}\n`;

function guide(
  purpose: string,
  synopsis: string,
  flags: readonly string[],
  output: string,
  examples: readonly string[],
) {
  return { purpose, synopsis, flags, output, examples };
}

export const profileGuides = {
  profile: guide(
    "Discover, create or delete Profiles.",
    "todo profile list | todo profile create <name> | todo profile use [<name>] | todo profile delete <name>",
    [],
    "Choose list, create, use or delete. JSON help returns generated_at and text.",
    ["todo profile list", "todo profile delete personal --dry-run"],
  ),
  "profile list": guide(
    "List active Profiles and their Task counts.",
    "todo profile list [--projects]",
    [
      "--projects (include defined Projects with stable ids, including empty Profiles)",
    ],
    "json returns generated_at and profiles, including open_task_count, inbox_task_count, and visible_task_count. --projects adds projects to every Profile, including [] for empty Profiles and Projects with no Tasks. Global --profile selects the stored credential unless --credential-profile is supplied; it does not change credential scope. Deleted Profiles stay hidden.",
    ["todo profile list --format json"],
  ),
  "profile create": guide(
    "Create another Profile in a database that already has an Owner. For the first Profile and the Owner passphrase, use todo init.",
    "todo profile create <name> [--dry-run]",
    [
      "--dry-run (default false, check the name and the Session without writes)",
    ],
    "json returns generated_at, profile {id,name} and dry_run; id is null in a dry run. A name that is taken, ignoring case, exits 2 with profile_exists. It needs an Owner Session on this machine: a Token exits 3.",
    [
      "todo profile create personal --dry-run",
      "todo profile create personal --format json",
    ],
  ),
  "profile delete": guide(
    "Delete an empty Profile, or explicitly delete its visible Tasks first. The last remaining Profile cannot be deleted.",
    "todo profile delete <name> [--with-tasks] [--dry-run]",
    [
      "--with-tasks (default false, delete visible Tasks recoverably first)",
      "--dry-run (default false, report without writes or a Snapshot)",
    ],
    "json reports generated_at, profile, dry_run, tasks_affected, sessions_revoked and access_tokens_revoked. A non-empty refusal exits 2 with the visible Task count and --with-tasks recovery.",
    [
      "todo profile delete personal --dry-run",
      "todo profile delete personal --with-tasks --format json",
    ],
  ),
  "profile use": guide(
    "Set or clear the local default CLI Profile stored in cli-state.json.",
    "todo profile use [<name>] [--clear]",
    [
      "--clear (default false, clear the stored default Profile and revert to default)",
    ],
    "json returns generated_at, active_profile (string or null), effective_profile, and cleared. Explicit --profile always overrides the stored default.",
    [
      "todo profile use work",
      "todo profile use --clear",
      "todo profile use work --format json",
    ],
  ),
  lookup: guide(
    "Explicitly find Tasks by id prefix across Profiles available to this credential.",
    "todo lookup --prefix <hex-prefix>",
    [
      "--prefix <value> (required, 1 through 36 hex digits or hyphens; no trimming)",
    ],
    "JSON returns generated_at, the original prefix and matches (always an array). Each match has profile {id,name}, task_id, title and project (name or null). Markdown and table include a quoted todo show command with --credential-profile when the credential file differs from the result Profile. Deleted Tasks and Profiles are excluded. Empty results succeed. No selected Profile changes; mutations still require a full id and an explicit Profile.",
    ["todo lookup --prefix 45A3 --format json"],
  ),
} as const;
