import type { Schema } from "effect";
import type { M63CliPlan } from "./oracle-m63-cli-plans.ts";
import { type M63Plan, plan } from "./oracle-m63-plan.ts";

/**
 * The inputs of `cli-profile-scope`: what a credential that cannot reach the Profile a CLI command
 * names gets, and what each build writes into its Operation log about it (P1 886e3d5a).
 *
 * It runs in the M6-3 session (Profiles `m63-a` and `m63-b`, the Owner, and the Tokens writer,
 * reader, other and unscoped), so no second credential helper exists. The Scenario file is the
 * observed literals around these inputs; a test keeps the two together.
 *
 * Every arm is bracketed by two `add`s of the Owner: the first gives the position its rows are
 * counted after (`since`), the second gives the position after it, which shows how many operations
 * the arm wrote. Rows are read one Profile at a time and without their positions (`bare`), so an
 * arm that writes an extra row moves only its own Profile's rows, never a later arm's.
 *
 * - A, B and C stand on one (credential, Profile) pair each, because a build writes one rejected
 *   row per credential, Profile, action and UTC minute. A: a foreign Token shows, edits, lists and
 *   shows again (the repeats write nothing). B: the same refusal where the FIRST request is a list.
 *   C: an edit first, whose own read of the Task is the extra request. Each follows an
 *   `auth-window`, so no arm straddles a minute.
 * - D gives every command its own fresh Profile, so its row shows which action that command
 *   records, and the command is the only thing that wrote it.
 * - H: the same refusal read as Markdown and as a table, on a fresh Profile each.
 * - E: an absent Profile, and the arms that are not the `--profile` path (a Move or Copy to a
 *   destination the Token cannot see, a read-only Token's Revert).
 * - G: a destination that is not there or that a Token cannot see, sent over HTTP and by the CLI,
 *   for a session, a scoped Token and an unscoped Token.
 * - F: a Profile deleted and made again has a random id; addressed by its NAME, candidate 15 files
 *   the row under that id.
 * - I: reads and stream opens on a Profile that was deleted, over HTTP, for a Token and the Owner
 *   (P1 dc37e014, part 4).
 *
 * Every refusal step ends the same way on both builds (exit 3 and the same text); what differs, if
 * anything, is only in the rows and the positions after them.
 */
export const profileScopeScenario = "cli-profile-scope";

type Json = Schema.Json;
type Binding = {
  readonly inputPath: string;
  readonly step: string;
  readonly path: string;
};
export type ScopeStep = {
  readonly id: string;
  readonly surface: "cli" | "http";
  readonly input: Json;
  readonly bindings?: readonly Binding[];
};

const owner = "m63-owner";
const writer = "m63-writer";
const reader = "m63-reader";
const other = "m63-other";
const unscoped = "m63-unscoped";
const task = { step: "ps-seed", path: "/output/value/task/id" } as const;

/** Where `GET /profiles` lists the recreated Profile: the list is sorted by name, so after m63-a, m63-b, the 22 of arm D and `ps-dest` of arm E, before `ps-h1`. */
export const recreatedAt = 25;

/** Binds the null slots of `words`, in order, to `bindings`. */
function withSlots(
  id: string,
  surface: ScopeStep["surface"],
  input: Json,
  words: readonly (string | null)[],
  where: string,
  bindings: readonly Binding[] = [],
): ScopeStep {
  const nulls = words.flatMap((word, index) => (word === null ? [index] : []));
  if (nulls.length !== bindings.length)
    throw new Error(
      `Step ${id} has ${nulls.length} slots, ${bindings.length} bindings`,
    );
  return {
    id,
    surface,
    input,
    ...(bindings.length > 0 && {
      bindings: bindings.map((binding, index) => ({
        ...binding,
        inputPath: `${where}/${nulls[index]}`,
      })),
    }),
  };
}

function cliStep(
  id: string,
  head: readonly (string | null)[],
  options: {
    readonly cred?: string | null;
    readonly profile?: string | null;
    readonly after?: readonly string[];
    readonly bindings?: readonly Binding[];
    /** `md` and `table` read the answer as bytes: the text is the whole observation. */
    readonly format?: "json" | "md" | "table";
  } = {},
): ScopeStep {
  const {
    cred = owner,
    profile = "m63-a",
    after = [],
    bindings,
    format = "json",
  } = options;
  const argv = [
    ...head,
    "--profile",
    profile,
    ...(cred === null ? [] : ["--credential-profile", cred]),
    ...after,
    "--format",
    format,
  ];
  return withSlots(
    id,
    "cli",
    { argv, output: format === "json" ? "json" : "bytes" } as Json,
    argv,
    "/argv",
    bindings,
  );
}

const slot = (from: { step: string; path: string }): Binding => ({
  inputPath: "",
  ...from,
});
const onTask = [slot(task)];

const request = (
  id: string,
  method: string,
  segments: readonly (string | null)[],
  bearer: string,
  json?: Json,
  bindings?: readonly Binding[],
): ScopeStep =>
  withSlots(
    id,
    "http",
    {
      kind: "request",
      method,
      segments: [...segments],
      bearer,
      ...(json !== undefined && { json }),
    } as Json,
    segments,
    "/segments",
    bindings,
  );

const window = (id: string): ScopeStep => ({
  id,
  surface: "http",
  input: { kind: "auth-window" },
});

/** The position an arm's rows are counted after: its opening `add`. */
const positionOf = (step: string) =>
  slot({ step, path: "/output/value/operation_position/seq" });

/** One Profile's rows since an arm opened, without positions. */
function rowsOf(
  id: string,
  open: string,
  filter:
    | { readonly profile: string }
    | { readonly unnamed: true }
    | { readonly profileFrom: Binding },
): ScopeStep {
  const named = "profileFrom" in filter;
  return {
    id,
    surface: "http",
    input: {
      kind: "auth-rejections",
      since: null,
      bare: true,
      ...("profile" in filter && { profile: filter.profile }),
      ...("unnamed" in filter && { unnamed: true }),
      ...(named && { profile: null }),
    } as Json,
    bindings: [
      { ...positionOf(open), inputPath: "/since" },
      ...(named ? [{ ...filter.profileFrom, inputPath: "/profile" }] : []),
    ],
  };
}

/**
 * The two `add`s that bracket an arm, the steps between, and the count of operations between the
 * two `add`s. The positions of the `add`s themselves are not compared (each follows every row an
 * earlier arm wrote); the count is.
 */
const arm = (name: string, ...between: readonly ScopeStep[]) => [
  cliStep(`ps-${name}-open`, ["add", `Scope ${name} open`]),
  ...between,
  cliStep(`ps-${name}-close`, ["add", `Scope ${name} close`]),
  {
    id: `ps-${name}-span`,
    surface: "http",
    input: { kind: "audit-span", from: null, to: null } as Json,
    bindings: [
      { ...positionOf(`ps-${name}-open`), inputPath: "/from" },
      { ...positionOf(`ps-${name}-close`), inputPath: "/to" },
    ],
  } satisfies ScopeStep,
];

/** Every command that works inside a Profile, with the flags that let it reach the server, in the order of candidate 15's help. */
const commands: readonly {
  readonly name: string;
  readonly head: readonly (string | null)[];
  readonly after?: readonly string[];
  readonly bindings?: readonly Binding[];
}[] = [
  { name: "list", head: ["list"] },
  { name: "review-daily", head: ["review", "daily"] },
  { name: "review-weekly", head: ["review", "weekly"] },
  { name: "export", head: ["export"] },
  { name: "sync-obsidian", head: ["sync", "obsidian", "--vault", "vault"] },
  { name: "show", head: ["show", null], bindings: onTask },
  { name: "history", head: ["history", null], bindings: onTask },
  { name: "add", head: ["add", "Scope probe"] },
  { name: "add-parse", head: ["add", "--parse", "Scope probe p1"] },
  {
    name: "edit",
    head: ["edit", null, "--title", "Scope renamed"],
    after: ["--expected-version", "1"],
    bindings: onTask,
  },
  {
    name: "edit-project",
    head: ["edit", null, "--project", "Home"],
    after: ["--expected-version", "1"],
    bindings: onTask,
  },
  {
    name: "done",
    head: ["done", null],
    after: ["--expected-version", "1"],
    bindings: onTask,
  },
  {
    name: "cancel",
    head: ["cancel", null],
    after: ["--expected-version", "1"],
    bindings: onTask,
  },
  {
    name: "reopen",
    head: ["reopen", null],
    after: ["--expected-version", "1"],
    bindings: onTask,
  },
  {
    name: "rm",
    head: ["rm", null],
    after: ["--expected-version", "1"],
    bindings: onTask,
  },
  {
    name: "rm-force",
    head: ["rm", null, "--force"],
    after: ["--expected-version", "1"],
    bindings: onTask,
  },
  {
    name: "move",
    head: ["move", null, "--to", "m63-b"],
    after: ["--expected-version", "1"],
    bindings: onTask,
  },
  {
    name: "copy",
    head: ["copy", null, "--to", "m63-b"],
    after: ["--expected-version", "1"],
    bindings: onTask,
  },
  { name: "revert", head: ["revert", "1"], after: ["--expected-version", "1"] },
  { name: "done-no-version", head: ["done", null], bindings: onTask },
  {
    name: "rm-force-no-version",
    head: ["rm", null, "--force"],
    bindings: onTask,
  },
  {
    name: "edit-no-version",
    head: ["edit", null, "--title", "Scope renamed"],
    bindings: onTask,
  },
];

const numbered = (index: number) => String(index + 1).padStart(2, "0");
const moveTo = (id: string, cred: string, to: string) =>
  cliStep(id, ["move", null, "--to", to], {
    cred,
    after: ["--expected-version", "1"],
    bindings: onTask,
  });
const httpMove = (id: string, bearer: string, destination: string) =>
  request(
    id,
    "POST",
    ["profiles", "m63-a", "tasks", null, "move"],
    bearer,
    { from_version: 1, destination_profile: destination },
    onTask,
  );

/** The steps of the Scenario, in order. */
export const profileScopeSteps: readonly ScopeStep[] = [
  cliStep("ps-seed", ["add", "Scope seed"]),

  // A: one foreign pair; the repeats of a refusal write nothing.
  window("ps-window-a"),
  ...arm(
    "a",
    cliStep("ps-a-show", ["show", null], { cred: other, bindings: onTask }),
    cliStep("ps-a-edit", ["edit", null, "--title", "Scope edited"], {
      cred: other,
      after: ["--expected-version", "1"],
      bindings: onTask,
    }),
    cliStep("ps-a-list", ["list"], { cred: other }),
    cliStep("ps-a-show-again", ["show", null], {
      cred: other,
      bindings: onTask,
    }),
    rowsOf("ps-a-rows", "ps-a-open", { profile: "m63-a" }),
  ),

  // B: the first request on a fresh pair is a list.
  window("ps-window-b"),
  ...arm(
    "b",
    cliStep("ps-b-list", ["list"], { cred: writer, profile: "m63-b" }),
    cliStep("ps-b-show", ["show", null], {
      cred: writer,
      profile: "m63-b",
      bindings: onTask,
    }),
    rowsOf("ps-b-rows", "ps-b-open", { profile: "m63-b" }),
  ),

  // C: the first request on a fresh pair is an edit, which reads the Task first.
  window("ps-window-c"),
  ...arm(
    "c",
    cliStep("ps-c-edit", ["edit", null, "--title", "Scope edited"], {
      cred: reader,
      profile: "m63-b",
      after: ["--expected-version", "1"],
      bindings: onTask,
    }),
    rowsOf("ps-c-rows", "ps-c-open", { profile: "m63-b" }),
  ),

  // D: every command on its own fresh Profile the writer's Token cannot reach.
  ...arm(
    "d",
    ...commands.flatMap(({ name, head, after, bindings }, index) => {
      const profile = `ps-d${numbered(index)}`;
      return [
        cliStep(`ps-d${numbered(index)}-init`, ["init"], {
          profile,
          cred: null,
        }),
        cliStep(`ps-d${numbered(index)}-${name}`, head, {
          cred: writer,
          profile,
          ...(after && { after }),
          ...(bindings && { bindings }),
        }),
        rowsOf(`ps-d${numbered(index)}-rows`, "ps-d-open", { profile }),
      ];
    }),
  ),

  // H: the same refusal in the other two formats, each on a fresh Profile.
  cliStep("ps-h1-init", ["init"], { profile: "ps-h1", cred: null }),
  cliStep("ps-h2-init", ["init"], { profile: "ps-h2", cred: null }),
  window("ps-window-h"),
  ...arm(
    "h",
    cliStep("ps-h-show-md", ["show", null], {
      cred: writer,
      profile: "ps-h1",
      format: "md",
      bindings: onTask,
    }),
    cliStep("ps-h-show-table", ["show", null], {
      cred: writer,
      profile: "ps-h2",
      format: "table",
      bindings: onTask,
    }),
    rowsOf("ps-h1-rows", "ps-h-open", { profile: "ps-h1" }),
    rowsOf("ps-h2-rows", "ps-h-open", { profile: "ps-h2" }),
  ),

  // E: an absent Profile, and the arms off the `--profile` path. The destination of its Move and Copy
  // is a Profile of its own (`ps-dest`): since P1 dc37e014 a refused destination is filed under the
  // same action as arm B's refused list, and a build writes one row for each credential, Profile,
  // action, detail and minute, so a destination shared with an earlier arm could lose its row to it.
  cliStep("ps-e-dest-init", ["init"], { profile: "ps-dest", cred: null }),
  window("ps-window-e"),
  ...arm(
    "e",
    cliStep("ps-e-absent-show", ["show", null], {
      cred: writer,
      profile: "ps-absent",
      bindings: onTask,
    }),
    rowsOf("ps-e-absent-rows", "ps-e-open", { unnamed: true }),
    cliStep("ps-e-absent-owner", ["show", null], {
      profile: "ps-absent",
      bindings: onTask,
    }),
    rowsOf("ps-e-absent-owner-rows", "ps-e-open", { unnamed: true }),
    moveTo("ps-e-move-hidden", writer, "ps-dest"),
    moveTo("ps-e-move-reader", reader, "ps-dest"),
    cliStep("ps-e-copy-hidden", ["copy", null, "--to", "ps-dest"], {
      cred: writer,
      after: ["--expected-version", "1"],
      bindings: onTask,
    }),
    rowsOf("ps-e-destination-rows", "ps-e-open", { profile: "ps-dest" }),
    cliStep("ps-e-revert-reader", ["revert", null], {
      cred: reader,
      after: ["--expected-version", "1"],
      bindings: [positionOf("ps-seed")],
    }),
    rowsOf("ps-e-revert-rows", "ps-e-open", { profile: "m63-a" }),
  ),

  // G: a destination that is not there or that a Token cannot see.
  cliStep("ps-g-hid-init", ["init"], { profile: "ps-hid", cred: null }),
  window("ps-window-g"),
  ...arm(
    "g",
    moveTo("ps-g-cli-owner-absent", owner, "ps-nodest"),
    httpMove("ps-g-http-owner-absent", "owner", "ps-nodest"),
    moveTo("ps-g-cli-writer-absent", writer, "ps-nodest"),
    httpMove("ps-g-http-writer-hidden", "writer", "ps-hid"),
    httpMove("ps-g-http-writer-absent", "writer", "ps-nodest"),
    rowsOf("ps-g-absent-rows", "ps-g-open", { unnamed: true }),
    rowsOf("ps-g-hidden-rows", "ps-g-open", { profile: "ps-hid" }),
    moveTo("ps-g-cli-unscoped-absent", unscoped, "ps-nodest"),
    rowsOf("ps-g-unscoped-rows", "ps-g-open", { unnamed: true }),
  ),

  // F: a Profile deleted and made again, addressed by its name and by its id.
  cliStep("ps-f-init", ["init"], { profile: "ps-gone", cred: null }),
  request("ps-f-delete", "DELETE", ["profiles", "ps-gone"], "owner", {
    with_tasks: true,
    dry_run: false,
  }),
  cliStep("ps-f-recreate", ["init"], { profile: "ps-gone", cred: null }),
  request("ps-f-profiles", "GET", ["profiles"], "owner"),
  window("ps-window-f"),
  ...arm(
    "f",
    cliStep("ps-f-show-name", ["show", null], {
      cred: writer,
      profile: "ps-gone",
      bindings: onTask,
    }),
    cliStep("ps-f-show-id", ["show", null], {
      cred: reader,
      profile: null,
      bindings: [
        slot(task),
        slot({ step: "ps-f-profiles", path: `/body/${recreatedAt}/id` }),
      ],
    }),
    rowsOf("ps-f-old-id-rows", "ps-f-open", { profile: "ps-gone" }),
    rowsOf("ps-f-new-id-rows", "ps-f-open", {
      profileFrom: slot({
        step: "ps-f-profiles",
        path: `/body/${recreatedAt}/id`,
      }),
    }),
  ),

  // I: reads and stream opens on a Profile that was deleted (P1 dc37e014, part 4). Every one answers
  // 404; both builds file a refusal under the deleted Profile's id, once for each credential, action
  // and minute: `read` for a list, a show, a History and a catalog, `authenticate` for a quick-add
  // parse and for the stream open (candidate 15 has no Patch feed route, so only `/events`).
  cliStep("ps-i-init", ["init"], { profile: "ps-del", cred: null }),
  request("ps-i-delete", "DELETE", ["profiles", "ps-del"], "owner", {
    with_tasks: true,
    dry_run: false,
  }),
  window("ps-window-i"),
  ...arm(
    "i",
    request("ps-i-list", "GET", ["profiles", "ps-del", "tasks"], "unscoped"),
    request(
      "ps-i-show",
      "GET",
      ["profiles", "ps-del", "tasks", null],
      "unscoped",
      undefined,
      onTask,
    ),
    request(
      "ps-i-history",
      "GET",
      ["profiles", "ps-del", "tasks", null, "history"],
      "unscoped",
      undefined,
      onTask,
    ),
    request(
      "ps-i-catalog",
      "GET",
      ["profiles", "ps-del", "catalog"],
      "unscoped",
    ),
    request(
      "ps-i-quick-add",
      "POST",
      ["profiles", "ps-del", "quick-add", "parse"],
      "unscoped",
      { text: "Scope probe p1", now: "2026-11-22T12:00:00Z", time_zone: "UTC" },
    ),
    request("ps-i-events", "GET", ["profiles", "ps-del", "events"], "unscoped"),
    request("ps-i-owner-list", "GET", ["profiles", "ps-del", "tasks"], "owner"),
    request(
      "ps-i-owner-events",
      "GET",
      ["profiles", "ps-del", "events"],
      "owner",
    ),
    rowsOf("ps-i-rows", "ps-i-open", { profile: "ps-del" }),
  ),
];

/** The CLI steps, as the M6-3 classifier knows its plans. */
export const profileScopeCliPlans: readonly M63CliPlan[] = profileScopeSteps
  .filter(({ surface }) => surface === "cli")
  .map(({ id, input }) => ({
    id,
    output: (input as { output: "json" | "bytes" }).output,
    argv: (input as { argv: (string | null)[] }).argv,
  }));

/** The HTTP request steps, likewise. The audit steps are no request, and carry nothing volatile. */
export const profileScopeHttpPlans: readonly M63Plan[] = profileScopeSteps
  .filter(
    ({ surface, input }) =>
      surface === "http" && (input as { kind?: string }).kind === "request",
  )
  .map(({ id, input }) => {
    const { method, segments, bearer } = input as {
      method: string;
      segments: string[];
      bearer: string;
    };
    return plan(id, "request", method, segments, bearer);
  });

/**
 * True for the one leaf of a write that depends on how many rows every earlier arm wrote: its
 * operation position. The Scenario normalizes it (a positive integer) and compares each arm by the
 * count of operations between the arm's two `add`s instead.
 */
const positionIds = new Set(
  profileScopeSteps
    .filter(
      ({ input }) =>
        (input as { kind?: string; argv?: unknown }).argv !== undefined ||
        (input as { kind?: string }).kind === "request",
    )
    .map(({ id }) => id),
);
export const isProfileScopePosition = (step: string, path: string) =>
  positionIds.has(step) &&
  (path === "/output/value/operation_position/seq" ||
    path === "/body/operation_position/seq");
