import { Schema } from "effect";
import type { HttpSession } from "./http/driver.ts";

/**
 * One Driver step kind for the Task lookup, `m65-lookup-model`. Task ids are
 * allocated by each build and no create route takes one, so a prefix shorter than
 * a whole id, its upper-case form and a match that spans Profiles cannot be
 * compared byte by byte across builds: which Tasks collide differs per build. The
 * step instead sends the lookup itself, checks the answer against a model of the
 * world the Scenario declares, and returns only booleans, which both builds must
 * give alike.
 *
 * The model is independent of the answer. The expected matches, their order and
 * their shape come from the declared world alone (every id bound from an earlier
 * reply of the same build) and from the caller's declared visibility; nothing is
 * read from the lookup's reply to build them. The raw reply is recorded as
 * evidence and never compared.
 */
export const lookupKinds = ["m65-lookup-model"] as const;
export const isLookupKind = (kind: unknown): kind is "m65-lookup-model" =>
  kind === "m65-lookup-model";

const lowerUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const id = Schema.String.check(Schema.isPattern(lowerUuid));
const Entry = Schema.Struct({
  profile: Schema.NonEmptyString,
  profile_id: Schema.NonEmptyString,
  id,
  title: Schema.String,
  project: Schema.NullOr(Schema.String),
  state: Schema.Literals(["open", "done", "cancelled", "deleted"]),
});
const Prefix = Schema.Union([
  Schema.Struct({ literal: Schema.String }),
  Schema.Struct({
    from: id,
    length: Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(36),
    ),
    upper: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    shared: Schema.Literal("profiles"),
    upper: Schema.optionalKey(Schema.Boolean),
  }),
]);
const decodeStep = Schema.decodeUnknownSync(
  Schema.Struct({
    kind: Schema.Literal("m65-lookup-model"),
    bearer: Schema.NonEmptyString,
    prefix: Prefix,
    world: Schema.NonEmptyArray(Entry),
    visible: Schema.Union([
      Schema.Literal("all"),
      Schema.Array(Schema.NonEmptyString),
    ]),
  }),
  { onExcessProperty: "error" },
);
type Step = ReturnType<typeof decodeStep>;
type Entry = Step["world"][number];

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byNameIdTask = (a: Entry, b: Entry) =>
  compare(a.profile, b.profile) ||
  compare(a.profile_id, b.profile_id) ||
  compare(a.id, b.id);

/** The Tasks that exist: every one of the world that is not deleted. */
function live(step: Step) {
  return step.world.filter((entry) => entry.state !== "deleted");
}

/** The Tasks the caller may be shown: the live ones of the Profiles it is declared to see. */
function seen(step: Step) {
  return live(step).filter(
    (entry) => step.visible === "all" || step.visible.includes(entry.profile),
  );
}

/**
 * The prefix the step sends: a literal, the first characters of an echoed id, or the
 * smallest first character that live Tasks of two Profiles share. The shared
 * character is read from the whole world, not from what the caller may see: a scoped
 * caller asks for a character two Profiles share and is shown only its own.
 */
export function lookupPrefix(step: Step) {
  const { prefix } = step;
  if ("literal" in prefix) return prefix.literal;
  const text =
    "from" in prefix
      ? prefix.from.slice(0, prefix.length)
      : sharedCharacter(live(step));
  return prefix.upper === true ? text.toUpperCase() : text;
}

function sharedCharacter(entries: readonly Entry[]) {
  const profiles = new Map<string, Set<string>>();
  for (const entry of entries) {
    const first = entry.id.slice(0, 1);
    profiles.set(first, (profiles.get(first) ?? new Set()).add(entry.profile));
  }
  const chosen = [...profiles]
    .filter(([, names]) => names.size >= 2)
    .map(([first]) => first)
    .sort(compare)[0];
  if (chosen === undefined)
    throw new Error("No first character is shared by Tasks of two Profiles");
  return chosen;
}

/** What the lookup must answer, from the declared world only. */
export function expectedMatches(step: Step) {
  const prefix = lookupPrefix(step).toLowerCase();
  return seen(step)
    .filter((entry) => entry.id.startsWith(prefix))
    .sort(byNameIdTask)
    .map((entry) => ({
      profile: { id: entry.profile_id, name: entry.profile },
      task_id: entry.id,
      title: entry.title,
      project: entry.project,
    }));
}

const matchKeys = ["profile", "project", "task_id", "title"];
const profileKeys = ["id", "name"];
const sameKeys = (value: unknown, keys: readonly string[]) =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).sort().join() === keys.join();

type Match = {
  readonly profile: { readonly id: string; readonly name: string };
  readonly task_id: string;
};

/** The booleans of one lookup: the build's own answer against the model. */
export function judge(step: Step, status: number, reply: unknown) {
  const expected = expectedMatches(step);
  const list = Array.isArray(reply) ? (reply as readonly Match[]) : undefined;
  const shaped =
    list?.every(
      (item) =>
        sameKeys(item, matchKeys) && sameKeys(item.profile, profileKeys),
    ) ?? false;
  return {
    status,
    array: list !== undefined,
    shapeKeys: shaped,
    orderedByNameIdTask:
      shaped &&
      (list ?? []).every((item, at, all) => {
        const before = all[at - 1];
        return (
          before === undefined ||
          compare(before.profile.name, item.profile.name) < 0 ||
          (before.profile.name === item.profile.name &&
            (compare(before.profile.id, item.profile.id) < 0 ||
              (before.profile.id === item.profile.id &&
                compare(before.task_id, item.task_id) <= 0)))
        );
      }),
    equalsModel: JSON.stringify(reply) === JSON.stringify(expected),
    atLeastTwoProfiles:
      new Set(expected.map((match) => match.profile.id)).size >= 2,
  };
}

export type LookupContext = {
  readonly session: HttpSession;
  readonly credentials: ReadonlyMap<string, string>;
  readonly signal: AbortSignal;
  readonly recordEvidence?: ((raw: Schema.Json) => void) | undefined;
};

/** Sends the lookup as the named caller and returns the booleans of `judge`. */
export async function lookupStep(
  { session, credentials, signal, recordEvidence }: LookupContext,
  input: unknown,
) {
  const step = decodeStep(input);
  const token = credentials.get(step.bearer);
  if (token === undefined)
    throw new Error(`Unknown credential alias "${step.bearer}"`);
  const prefix = lookupPrefix(step);
  const response = await session.request(
    `/tasks/lookup?prefix=${encodeURIComponent(prefix)}`,
    { method: "GET", headers: { authorization: `Bearer ${token}` }, signal },
  );
  const text = await response.text();
  let reply: unknown = null;
  try {
    reply = JSON.parse(text);
  } catch {
    reply = text;
  }
  recordEvidence?.({
    kind: "m65-lookup-reply",
    prefix,
    status: response.status,
    body: reply as Schema.Json,
  });
  return judge(step, response.status, reply);
}
