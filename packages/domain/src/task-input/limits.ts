import { Schema } from "effect";
import { TaskId } from "../entities/ids.ts";
import { Instant, TaskTime } from "../entities/time.ts";
import { tagNameParts } from "./tag-name.ts";

const inputLimits = {
  title: 1_000,
  description: 100_000,
  name: 200,
  externalId: 1_000,
  path: 4_096,
  url: 8_192,
  reason: 1_000,
  searchText: 200,
  rrule: 1_000,
  exdates: 1_000,
  passphrase: 1_024,
  tagsPerTask: 100,
  attachmentsPerTask: 100,
  time: 128,
  instant: 40,
  id: 200,
} as const;

export { inputLimits };

const characters = (maximum: number) => Schema.isMaxLength(maximum);
const items = (maximum: number) => Schema.isMaxLength(maximum);

export const TitleInput = Schema.NonEmptyString.check(
  Schema.isPattern(/\S/),
  characters(inputLimits.title),
);
export const DescriptionInput = Schema.String.check(
  characters(inputLimits.description),
);
export const NameInput = Schema.String.check(characters(inputLimits.name));
export const NonEmptyNameInput = Schema.NonEmptyString.check(
  characters(inputLimits.name),
);
export const ExternalIdInput = Schema.NonEmptyString.check(
  Schema.isPattern(/\S/),
  characters(inputLimits.externalId),
);
// Tag names split on commas and are stored lowercased, which can lengthen
// them, so each stored part is checked too.
const TagNameInput = NameInput.check(
  Schema.makeFilter(
    (value) =>
      tagNameParts([value]).every((part) => part.length <= inputLimits.name) ||
      `Tag names have at most ${inputLimits.name} characters.`,
  ),
);
export const TagNamesInput = Schema.Array(TagNameInput).check(
  items(inputLimits.tagsPerTask),
);
// Ids a client names. Stored ids are unlimited; real ones are short.
export const TaskIdInput = TaskId.check(Schema.isMaxLength(inputLimits.id));

export const InstantInput = Instant.check(
  Schema.isMaxLength(inputLimits.instant),
);
export const TaskTimeInput = TaskTime.check(
  Schema.makeFilter(
    (value) =>
      (JSON.stringify(value)?.length ?? 0) <= inputLimits.time ||
      `A time must be at most ${inputLimits.time} characters of JSON.`,
  ),
);
export const limitedItems = <S extends Schema.Top>(item: S, maximum: number) =>
  Schema.Array(item).check(items(maximum));

export const TaskIdPrefix = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(36),
  Schema.isPattern(/^[0-9A-Fa-f-]+$/u),
).annotate({
  description:
    "Case-insensitive literal Task id prefix. Hex digits and hyphens only.",
});
