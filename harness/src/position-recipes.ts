/**
 * How to provision a fresh Store, on either build, for a Scenario that has no runner of its own: its Profile, the Tokens its
 * bearer labels name, and what the oracle rules read from the session. P1 21b3086e.
 *
 * A Scenario's own steps pin most of this, so each recipe is read from them: the names, scopes and Profiles of the Tokens from
 * the Token listing steps and the oracle rules, the first literal position from the first write. A recipe is the order the Owner
 * issues Tokens in as well, because each Token is one operation and the Scenario's first position counts them.
 */

export type RecipeToken = {
  /** The `bearer` label the Scenario's steps use. */
  readonly label: string;
  /** The Token's public name. */
  readonly name: string;
  readonly scope: "read-write" | "read-only";
  readonly profile: string;
};

/** What the oracle rules decode from the session besides the credentials. */
export type RecipeSessionKind =
  /** Nothing: the Scenario reads no session field. */
  | "none"
  /** `bulkWriter`, `bulkReader` (the Tokens' public entries) and `storeUserVersion`: Batch Edit and Import. */
  | "bulk"
  /** `attachmentWriter` (the writer Token's public entry) and `database` (its absolute path): Attachments. */
  | "attachments";

export type Recipe = {
  readonly scenario: string;
  /** The Profile `init` makes first, and the one every Token below is scoped to unless it names another. */
  readonly profile: string;
  /** The label the Scenario gives the Owner's Session, when a step names it. */
  readonly owner: string | undefined;
  /** In issue order. */
  readonly tokens: readonly RecipeToken[];
  readonly session: RecipeSessionKind;
  /** The Scenario's first literal Operation-log position, when it pins one: the setup leaves the log one operation before it. */
  readonly firstWrite: number | undefined;
};

const writer = (label: string, name: string, profile: string): RecipeToken => ({
  label,
  name,
  scope: "read-write",
  profile,
});
const reader = (label: string, name: string, profile: string): RecipeToken => ({
  label,
  name,
  scope: "read-only",
  profile,
});

/** The recipes, by Scenario id. Only the Scenarios whose setup is Tokens alone; the two that need seeded data are not here. */
const list: readonly Recipe[] = [
  {
    scenario: "http-m62-batch-edit",
    profile: "default",
    owner: "owner",
    tokens: [
      writer("writer", "batch-read-write", "default"),
      reader("reader", "batch-read-only", "default"),
    ],
    session: "bulk",
    firstWrite: 5,
  },
  {
    scenario: "http-m62-import",
    profile: "default",
    owner: "owner",
    tokens: [
      writer("writer", "import-read-write", "default"),
      reader("reader", "import-read-only", "default"),
    ],
    session: "bulk",
    firstWrite: 5,
  },
  {
    scenario: "http-m61-attachments",
    profile: "m61",
    owner: "owner",
    tokens: [
      writer("writer", "writer", "m61"),
      reader("reader", "reader", "m61"),
    ],
    session: "attachments",
    firstWrite: 5,
  },
  {
    scenario: "http-m54-series-occurrences",
    profile: "m54-series",
    owner: undefined,
    tokens: [writer("m54-series-writer", "m54-series-writer", "m54-series")],
    session: "none",
    firstWrite: undefined,
  },
  {
    scenario: "m7-9-missing-targets",
    profile: "missing-target",
    owner: "m79-owner",
    tokens: [writer("m79-task-writer", "m79-task-writer", "missing-target")],
    session: "none",
    firstWrite: undefined,
  },
  {
    scenario: "m7-9-refused-delete",
    profile: "refused-delete",
    owner: "m79-owner",
    tokens: [
      writer("m79-delete-writer", "m79-delete-writer", "refused-delete"),
    ],
    session: "none",
    firstWrite: undefined,
  },
  {
    scenario: "http-m53-quick-add",
    profile: "default",
    owner: undefined,
    tokens: [reader("m53-reader", "m53-reader", "default")],
    session: "none",
    firstWrite: undefined,
  },
];

export const recipes: ReadonlyMap<string, Recipe> = new Map(
  list.map((recipe) => [recipe.scenario, recipe] as const),
);
