import {
  LookupMatch,
  ProfileDeletionReport,
  ProfileSummary,
} from "@todo/contract";
import { Schema } from "effect";
import { expect, it } from "vitest";
import { mapStructs } from "../src/freeze-shape.ts";
import { printJson } from "../src/output.ts";
import {
  directoryOutput,
  LookupMatch15,
  LookupResponse15,
  lookupOutput,
  lookupResponse15,
  Profile15,
  ProfileDeletionReport15,
  ProfileListResponse15,
  ProfileSummary15,
  profileDeleteOutput,
  profileDeletionReport15,
  profileKeys,
  profileListOutput,
  profileListResponse15,
} from "../src/profile-shape.ts";
import { extra, objectCount, withExtras } from "./extras.ts";

// P2 bf9ff7ab: candidate 15 projection, schema freezing, and rendering parity for `profile list`, `profile delete`,
// and `lookup` (`d9a9ef9a:apps/cli/src/discovery.ts`, `discovery-render.test.ts`, and `packages/domain/src/*`).

const added = "zz_added";
const grow = <S extends Schema.Constraint>(schema: S) =>
  mapStructs(schema, (fields) => ({
    ...fields,
    [added]: Schema.optionalKey(Schema.String),
  }));
const encoded = (schema: Schema.Constraint, value: unknown) =>
  JSON.stringify(Schema.encodeSync(schema as never)(value as never));

const sampleProfile = {
  id: "prof-work",
  name: "Work",
  created_at: "2030-01-01T00:00:00.000Z",
  updated_at: "2030-01-01T00:00:00.000Z",
} as unknown as typeof Profile15.Type;

const decodeSummary = Schema.decodeUnknownSync(ProfileSummary);
const decodeMatch = Schema.decodeUnknownSync(LookupMatch);
const decodeDeletion = Schema.decodeUnknownSync(ProfileDeletionReport);

const sampleSummary = decodeSummary({
  ...sampleProfile,
  open_task_count: 2,
  inbox_task_count: 1,
  visible_task_count: 3,
  projects: [{ id: "proj-1", name: "Launch" }],
});

const sampleMatch = decodeMatch({
  profile: { id: "prof-work", name: "Work" },
  task_id: "45a312ac-0000-4000-8000-000000000001",
  title: "Write release notes",
  project: "Launch",
});

const sampleDeletion = decodeDeletion({
  operation_position: { generation: "gen-1", seq: 7 },
  generated_at: "2030-01-01T00:00:00.000Z",
  profile: sampleProfile,
  dry_run: false,
  tasks_affected: 2,
  sessions_revoked: 0,
  access_tokens_revoked: 1,
});

it("pins exact candidate 15 field order across every Profile and lookup schema", () => {
  expect(Object.keys(Profile15.fields)).toEqual([
    "id",
    "name",
    "created_at",
    "updated_at",
  ]);
  expect(Object.keys(ProfileSummary15.fields)).toEqual([
    "id",
    "name",
    "created_at",
    "updated_at",
    "open_task_count",
    "inbox_task_count",
    "visible_task_count",
    "projects",
  ]);
  expect(Object.keys(ProfileListResponse15.fields)).toEqual([
    "generated_at",
    "profiles",
  ]);
  expect(Object.keys(LookupMatch15.fields)).toEqual([
    "profile",
    "task_id",
    "title",
    "project",
  ]);
  expect(Object.keys(LookupResponse15.fields)).toEqual([
    "generated_at",
    "prefix",
    "matches",
  ]);
  expect(Object.keys(ProfileDeletionReport15.fields)).toEqual([
    "operation_position",
    "generated_at",
    "profile",
    "dry_run",
    "tasks_affected",
    "sessions_revoked",
    "access_tokens_revoked",
  ]);
  expect(profileKeys.length).toBe(6);
});

it("drops extra keys at every nesting depth for grown ProfileSummary, LookupMatch, and ProfileDeletionReport", () => {
  const grownSummary = grow(ProfileSummary);
  const grownList = {
    generated_at: "2030-01-01T00:00:00Z",
    profiles: [sampleSummary],
  };
  const grownMatch = grow(LookupMatch);
  const grownLookup = {
    generated_at: "2030-01-01T00:00:00Z",
    prefix: "45A3",
    matches: [sampleMatch],
  };
  const grownDeletion = grow(ProfileDeletionReport);

  expect(objectCount(sampleDeletion)).toBe(3);
  expect(
    encoded(
      Schema.Struct({
        generated_at: Schema.String,
        profiles: Schema.Array(grownSummary),
      }),
      withExtras(grownList, added),
    ),
  ).toContain(added);
  expect(
    encoded(profileListResponse15(grownSummary), withExtras(grownList, added)),
  ).toBe(encoded(ProfileListResponse15, grownList));

  expect(
    encoded(
      Schema.Struct({
        generated_at: Schema.String,
        prefix: Schema.String,
        matches: Schema.Array(grownMatch),
      }),
      withExtras(grownLookup, added),
    ),
  ).toContain(added);
  expect(
    encoded(lookupResponse15(grownMatch), withExtras(grownLookup, added)),
  ).toBe(encoded(LookupResponse15, grownLookup));

  expect(encoded(grownDeletion, withExtras(sampleDeletion, added))).toContain(
    added,
  );
  expect(
    encoded(
      profileDeletionReport15(grownDeletion),
      withExtras(sampleDeletion, added),
    ),
  ).toBe(encoded(ProfileDeletionReport15, sampleDeletion));

  expect(
    printJson(ProfileDeletionReport15, withExtras(sampleDeletion)),
  ).not.toContain(extra);
});

it("matches candidate 15 directoryOutput and profileListOutput across empty, populated, and missing-count cases", () => {
  expect(
    directoryOutput([
      sampleSummary,
      decodeSummary({
        ...sampleSummary,
        id: "prof-empty",
        name: "Empty",
        projects: [],
      }),
    ]),
  ).toBe(
    "## Work (prof-work)\n\n- Launch (proj-1)\n\n## Empty (prof-empty)\n\nNo Projects\n",
  );
  expect(directoryOutput([])).toBe("\n");
  expect(
    profileListOutput(
      [
        sampleSummary,
        decodeSummary({
          id: "prof-2",
          name: "Personal",
          created_at: "2030-01-01T00:00:00.000Z",
          updated_at: "2030-01-01T00:00:00.000Z",
          open_task_count: 0,
          inbox_task_count: 0,
        }),
      ],
      false,
    ),
  ).toBe("- Work (3 Tasks)\n- Personal (0 Tasks)\n");
  expect(profileListOutput([], false)).toBe("\n");
});

it("matches candidate 15 lookupOutput rendering and shell quoting across all discovery-render cases", () => {
  expect(lookupOutput([], "md", "default")).toBe("No matches\n");
  expect(lookupOutput([], "table", "default")).toBe("No matches\n");

  const apostrophe = decodeMatch({
    profile: { id: "owner's tasks", name: "Owner" },
    task_id: "ab000000-0000-4000-8000-000000000001",
    title: "Read the report",
    project: null,
  });
  expect(lookupOutput([apostrophe], "md", apostrophe.profile.id)).toBe(
    "Owner | owner's tasks | ab000000-0000-4000-8000-000000000001 | Read the report | No Project | todo show ab000000-0000-4000-8000-000000000001 --profile 'owner'\\''s tasks'\n",
  );

  const dashProfile = decodeMatch({
    profile: { id: "--owner's tasks", name: "Owner" },
    task_id: "ab000000-0000-4000-8000-000000000001",
    title: "Read",
    project: null,
  });
  for (const format of ["md", "table"] as const)
    expect(
      lookupOutput([dashProfile], format, dashProfile.profile.id),
    ).toContain(
      "todo show ab000000-0000-4000-8000-000000000001 --profile='--owner'\\''s tasks'",
    );

  const diffCred = decodeMatch({
    profile: { id: "--dest", name: "Destination" },
    task_id: "ab000000-0000-4000-8000-000000000001",
    title: "Read",
    project: null,
  });
  for (const format of ["md", "table"] as const)
    expect(lookupOutput([diffCred], format, "--source key")).toContain(
      "todo show ab000000-0000-4000-8000-000000000001 --profile=--dest --credential-profile='--source key'",
    );

  const dashTask = decodeMatch({
    profile: { id: "work", name: "Work" },
    task_id: "-ab",
    title: "Dash",
    project: null,
  });
  for (const format of ["md", "table"] as const)
    expect(lookupOutput([dashTask], format, "work")).toContain(
      "todo show --profile work -- -ab",
    );

  const colonQuote = decodeMatch({
    profile: { id: "Team: It's Work", name: "Work" },
    task_id: "ab",
    title: "Plain",
    project: null,
  });
  for (const format of ["md", "table"] as const)
    expect(lookupOutput([colonQuote], format, "-key")).toContain(
      "todo show ab --profile 'Team: It'\\''s Work' --credential-profile=-key",
    );

  const colonOnly = decodeMatch({
    profile: { id: "work:private", name: "Work" },
    task_id: "ab",
    title: "Plain",
    project: null,
  });
  expect(lookupOutput([colonOnly], "md", "work:private")).toBe(
    "Work | work:private | ab | Plain | No Project | todo show ab --profile work:private\n",
  );
  expect(lookupOutput([colonOnly], "table", "work:private")).toBe(
    "Profile\tProfile id\tTask id\tTitle\tProject\tShow\nWork\twork:private\tab\tPlain\tNo Project\ttodo show ab --profile work:private\n",
  );
});

it("formats profileDeleteOutput for live apply and dry-run", () => {
  expect(profileDeleteOutput(sampleDeletion, false)).toBe(
    'Deleted Profile "Work"; 2 Tasks; 1 Access Tokens revoked\n',
  );
  expect(
    profileDeleteOutput(
      decodeDeletion({ ...sampleDeletion, dry_run: true }),
      true,
    ),
  ).toBe('Would delete Profile "Work"; 2 Tasks; 1 Access Tokens revoked\n');
});
