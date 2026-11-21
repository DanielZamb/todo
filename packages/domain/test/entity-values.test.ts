import { expect, expectTypeOf, it } from "@effect/vitest";
import {
  Attachment,
  AttachmentId,
  CalendarDate,
  Instant,
  OccurrenceId,
  Profile,
  ProfileId,
  Project,
  ProjectId,
  SeriesId,
  Tag,
  TagId,
  TaskId,
  TaskPriority,
  TaskStatus,
  TimeZoneId,
  type Version,
} from "@todo/domain";
import { Schema } from "effect";

it("decodes literal IDs on Project, Tag, and Profile", () => {
  const profile = Schema.decodeUnknownSync(Profile)({
    id: "work",
    name: "Work",
    created_at: "2024-02-29T13:00:00Z",
    updated_at: "2024-02-29T13:00:00Z",
  });
  const project = Schema.decodeUnknownSync(Project)({
    id: "project-1",
    profile_id: "work",
    name: "Release",
    created_at: "2024-02-29T13:00:00Z",
    updated_at: "2024-02-29T13:00:00Z",
  });
  const tag = Schema.decodeUnknownSync(Tag)({
    id: "tag-1",
    profile_id: "work",
    name: "writing",
  });
  expect([
    project.id,
    tag.id,
    profile.id,
    project.profile_id,
    tag.profile_id,
  ]).toEqual(["project-1", "tag-1", "work", "work", "work"]);
  expectTypeOf<Profile["id"]>().toEqualTypeOf<ProfileId>();
  expectTypeOf<Project["id"]>().toEqualTypeOf<ProjectId>();
  expectTypeOf<Tag["id"]>().toEqualTypeOf<TagId>();
  expectTypeOf<Project["profile_id"]>().toEqualTypeOf<ProfileId>();
  expectTypeOf<Tag["profile_id"]>().toEqualTypeOf<ProfileId>();
});

it.each([
  ["AttachmentId", AttachmentId],
  ["OccurrenceId", OccurrenceId],
  ["ProfileId", ProfileId],
  ["ProjectId", ProjectId],
  ["SeriesId", SeriesId],
  ["TagId", TagId],
  ["TaskId", TaskId],
] as const)("refuses an empty %s", (_, schema) => {
  expect(Schema.decodeUnknownResult(schema)("")._tag).toBe("Failure");
});

it("keeps branded IDs distinct from each other and plain strings", () => {
  expectTypeOf<string>().not.toExtend<
    | AttachmentId
    | OccurrenceId
    | ProfileId
    | ProjectId
    | SeriesId
    | TagId
    | TaskId
  >();
  expectTypeOf<TaskId>().not.toExtend<
    ProjectId | ProfileId | TagId | AttachmentId | OccurrenceId | SeriesId
  >();
  expectTypeOf<ProfileId>().not.toExtend<
    ProjectId | TagId | AttachmentId | OccurrenceId | SeriesId
  >();
  expectTypeOf<ProjectId>().not.toExtend<
    TagId | AttachmentId | OccurrenceId | SeriesId
  >();
  expectTypeOf<TagId>().not.toExtend<AttachmentId | OccurrenceId | SeriesId>();
  expectTypeOf<AttachmentId>().not.toExtend<OccurrenceId | SeriesId>();
  expectTypeOf<OccurrenceId>().not.toExtend<SeriesId>();
  expectTypeOf<number>().not.toExtend<Version>();
  expectTypeOf<string>().not.toExtend<CalendarDate | Instant | TimeZoneId>();
  expectTypeOf<CalendarDate>().not.toExtend<Instant | TimeZoneId>();
  expectTypeOf<Instant>().not.toExtend<TimeZoneId>();
});

it("accepts the carried Status and Priority literals", () => {
  const decodeStatus = Schema.decodeUnknownSync(TaskStatus);
  const decodePriority = Schema.decodeUnknownSync(TaskPriority);
  expect(
    ["open", "done", "cancelled", "snoozed"].map((status) =>
      decodeStatus(status),
    ),
  ).toEqual(["open", "done", "cancelled", "snoozed"]);
  expect(
    ["P1", "P2", "P3", "P4"].map((priority) => decodePriority(priority)),
  ).toEqual(["P1", "P2", "P3", "P4"]);
});

it("accepts the leap day of a leap year", () => {
  expect(Schema.decodeUnknownSync(CalendarDate)("2024-02-29")).toBe(
    "2024-02-29",
  );
});

it("requires the four-digit year, month, and day shape", () => {
  expect(Schema.is(CalendarDate)("+010000-01")).toBe(false);
});

it("refuses an invalid calendar date in an Instant", () => {
  expect(Schema.is(Instant)("2024-02-30T13:00:00Z")).toBe(false);
});

it("requires UTC notation for an Instant", () => {
  expect(Schema.is(Instant)("2024-02-29T13:00:00-05:00")).toBe(false);
});

it("refuses a numeric offset as a named zone", () => {
  expect(Schema.is(TimeZoneId)("+05:30")).toBe(false);
});

const attachment = {
  id: "attachment-1",
  added_at: "2024-02-29T13:05:00Z",
};

it("keeps older image Attachments without a byte size", () => {
  const image = { ...attachment, kind: "image", path: "/scratch/image.png" };
  expect(Schema.decodeUnknownSync(Attachment)(image)).toStrictEqual(image);
});

it.each([
  ["relative file path", { kind: "file", path: "draft.md" }],
  ["path with NUL", { kind: "image", path: "/draft\0.png" }],
  ["zero image size", { kind: "image", path: "/draft.png", byte_size: 0 }],
  [
    "fractional image size",
    { kind: "image", path: "/draft.png", byte_size: 1.5 },
  ],
  ["link without URI scheme", { kind: "link", url: "draft" }],
  ["link with whitespace", { kind: "link", url: "urn:todo:draft name" }],
])("refuses %s in an Attachment", (_, location) => {
  expect(
    Schema.decodeUnknownResult(Attachment)({ ...attachment, ...location })._tag,
  ).toBe("Failure");
});
