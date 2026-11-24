import {
  OperationPosition,
  SeriesRule,
  Task,
  TaskRead,
  TaskWrite,
} from "@todo/contract";
import { Schema } from "effect";

// The shapes the CLI prints (P2 56ed3610). Candidate 15 prints JSON through `encodeResponse(schema, value)`, a schema
// encode, so a key its schema does not name is dropped. The rewrite shares its contract with the server, so a schema built
// from the contract's own objects moves whenever the server gains a field, and the CLI's bytes with it. These shapes keep
// the contract's types and checks and name their keys here, in candidate 15's order (with the Ledger's approved
// differences: a Task prints one `version` where candidate 15 prints `entity_version` and `row_version`): a field the
// contract gains is not named, so the encode drops it. A shape that carries a nested object is built from the frozen pieces
// below, never from the contract's whole struct. Each key list cites the candidate 15 source it follows (commit d9a9ef9a).
//
// Each shape is a function of the contract structs it freezes, so a test can hand it a struct that has GROWN (an extra
// optional field, as the server adds one) and see the key not reach the output; the exports apply the functions to the
// contract as it is.

type Source<Fields extends Schema.Struct.Fields> = {
  readonly fields: Fields;
  readonly ast: { readonly annotations?: object | undefined };
};
type Has<Keys extends string> = Schema.Struct.Fields &
  Record<Keys, Schema.Struct.Fields[string]>;

/**
 * These fields, in the order of `keys`. (`Struct.pick` keeps the SOURCE struct's order, so it would leave the order of a
 * printed key to the contract: reordering a contract struct would move the CLI's bytes.)
 */
export const pickInOrder = <
  const Fields extends Schema.Struct.Fields,
  const Keys extends keyof Fields & string,
>(
  fields: Fields,
  keys: readonly Keys[],
) =>
  Object.fromEntries(keys.map((key) => [key, fields[key]])) as Pick<
    Fields,
    Keys
  >;

/** The struct, with only these keys, in this order, and the annotations (identifier, description) the struct carries. */
export const frozen = <
  const Fields extends Schema.Struct.Fields,
  const Keys extends keyof Fields & string,
>(
  struct: Source<Fields>,
  keys: readonly Keys[],
) =>
  Schema.Struct(pickInOrder(struct.fields, keys)).annotate(
    // The annotations are the struct's own, read back from its AST: the same identifier and description go in.
    (struct.ast.annotations ?? {}) as never,
  );

/** A Task's time: `ZonedInstant` and `DateValue` (candidate 15 `time.ts`). */
export const taskTime15 = <
  Zoned extends Has<"kind" | "utc" | "time_zone">,
  Dated extends Has<"kind" | "date">,
>(
  zoned: Source<Zoned>,
  dated: Source<Dated>,
) =>
  Schema.Union([
    frozen(zoned, ["kind", "utc", "time_zone"]),
    frozen(dated, ["kind", "date"]),
  ]);

/** `OccurrenceOrigin`, c15 `entities.ts:85`. */
export const occurrence15 = <
  Occurrence extends Has<"id" | "series_id" | "date">,
  Time extends Schema.Constraint,
>(
  occurrence: Source<Occurrence>,
  time: Time,
) =>
  Schema.Struct({
    ...pickInOrder(occurrence.fields, ["id", "series_id", "date"]),
    time: Schema.optionalKey(time),
  });

/** `Recurrence`, c15 `entities.ts:49`. */
export const recurrence15 = <
  Recurrence extends Has<"rrule">,
  Time extends Schema.Constraint,
>(
  recurrence: Source<Recurrence>,
  time: Time,
) =>
  Schema.Struct({
    dtstart: time,
    ...pickInOrder(recurrence.fields, ["rrule"]),
    exdate: Schema.Array(time),
  });

/**
 * The attachment members, c15 `attachments.ts:35-62`: the common keys, then the location (`path`, or `url`), an image's
 * `byte_size`; a printed Task adds `exists` last.
 */
export const attachmentView15 = <
  File extends Has<"id" | "name" | "label" | "added_at" | "kind" | "path">,
  Image extends Has<
    "id" | "name" | "label" | "added_at" | "kind" | "path" | "byte_size"
  >,
  Link extends Has<"id" | "name" | "label" | "added_at" | "kind" | "url">,
  Status extends Schema.Struct.Fields,
>(
  members: {
    readonly file: Source<File>;
    readonly image: Source<Image>;
    readonly link: Source<Link>;
  },
  status: Status,
) =>
  Schema.Union([
    Schema.Struct({
      ...pickInOrder(members.file.fields, [
        "id",
        "name",
        "label",
        "added_at",
        "kind",
        "path",
      ]),
      ...status,
    }),
    Schema.Struct({
      ...pickInOrder(members.image.fields, [
        "id",
        "name",
        "label",
        "added_at",
        "kind",
        "path",
        "byte_size",
      ]),
      ...status,
    }),
    Schema.Struct({
      ...pickInOrder(members.link.fields, [
        "id",
        "name",
        "label",
        "added_at",
        "kind",
        "url",
      ]),
      ...status,
    }),
  ]);

/** `remaining_energy` and a search match, c15 `presentation.ts` (`DependencyReadFields`, `SearchMatches`). */
export const remainingEnergy15 = <Energy extends Has<"energy" | "unweighted">>(
  energy: Source<Energy>,
) => frozen(energy, ["energy", "unweighted"]);
export const searchMatch15 = <Match extends Has<"field" | "start" | "end">>(
  match: Source<Match>,
) => frozen(match, ["field", "start", "end"]);

/** `DependencyWarning`, c15 `dependency-contract.ts:21`: a count warning and a redundancy warning. */
export const dependencyWarning15 = <
  Many extends Has<"code" | "message" | "dependent_id" | "count">,
  Redundant extends Has<
    "code" | "message" | "dependent_id" | "blocker_id" | "path"
  >,
>(
  many: Source<Many>,
  redundant: Source<Redundant>,
) =>
  Schema.Union([
    frozen(many, ["code", "message", "dependent_id", "count"]),
    frozen(redundant, [
      "code",
      "message",
      "dependent_id",
      "blocker_id",
      "path",
    ]),
  ]);

/** c15 `committed-operations.ts:15`. */
export const operationPosition15 = <Position extends Has<"generation" | "seq">>(
  position: Source<Position>,
) => frozen(position, ["generation", "seq"]);

// The contract's structs, as they are.
const [zoned, dated] = Task.fields.scheduled_at.members[0].members;
export const TaskTime15 = taskTime15(zoned, dated);
export const Occurrence15 = occurrence15(
  TaskRead.fields.occurrence.members[0],
  TaskTime15,
);
export const Recurrence15 = recurrence15(
  SeriesRule.fields.recurrence,
  TaskTime15,
);
const [file, image, link] = Task.fields.attachments.schema.value.members;
export const AttachmentView15 = <Status extends Schema.Struct.Fields>(
  status: Status,
) => attachmentView15({ file, image, link }, status);
export const RemainingEnergy15 = remainingEnergy15(
  TaskRead.fields.remaining_energy.schema,
);
export const SearchMatch15 = searchMatch15(
  TaskRead.fields.search_matches.schema.value,
);
const [many, redundant] =
  TaskWrite.fields.dependency_warnings.schema.value.members;
export const DependencyWarning15 = dependencyWarning15(many, redundant);
export const OperationPosition15 = operationPosition15(OperationPosition);
