import {
  CalendarDate,
  Instant,
  ProfileId,
  ProjectId,
  TagId,
  Task,
  TaskId,
} from "@todo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint } from "effect/http-api";
import { ProfileCatalog, ProjectSummary, TagSummary } from "../sync/catalog.ts";
import { NonnegativeInteger } from "../sync/view.ts";
import { TaskFilters } from "../task/filters.ts";
import { TaskRead } from "../task/replies.ts";
import {
  FilterUsageError,
  Forbidden,
  InternalError,
  ProfileNotFound,
  QueryRejected,
  SearchTooBroadResponse,
} from "./errors.ts";
import { RequestDecoding } from "./middleware.ts";
import { ProfileList } from "./profiles.ts";

const profile = { profile: ProfileId };
const scopedErrors = [QueryRejected, Forbidden, ProfileNotFound, InternalError];
export const Projects = Schema.Array(ProjectSummary);
export const Tags = Schema.Array(TagSummary);

export const PlanningViewName = Schema.Literals([
  "today",
  "overdue",
  "scheduled",
  "inbox",
]);
const PlanningGroupName = Schema.Literals([
  "Overdue",
  "Due today",
  "Scheduled today",
  "Scheduled",
  "Inbox",
]);
const planningClockQuery = {
  now: Schema.optionalKey(Instant),
  time_zone: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "The client's IANA time zone. Today is the date of now there. Without it, today is the date of now in the server's own zone. An instant falls on its date in the zone stored with it either way. An unknown zone is invalid_args.",
    }),
  ),
};
export const PlanningView = Schema.Struct({
  name: PlanningViewName,
  now: Instant,
  groups: Schema.Array(
    Schema.Struct({
      name: PlanningGroupName,
      tasks: Schema.Array(Task),
    }),
  ),
});
export type PlanningView = typeof PlanningView.Type;

export const CatalogViewName = Schema.Literals([
  "all",
  ...PlanningViewName.literals,
]);
const CatalogGroupName = Schema.Literals([
  "P1",
  "P2",
  "P3",
  "P4",
  "Dependency order",
  "Lightest first",
  ...PlanningGroupName.literals,
]);
export type CatalogViewName = typeof CatalogViewName.Type;
const CatalogQuery = Schema.Struct({
  view: Schema.optionalKey(CatalogViewName),
  tasks: Schema.optionalKey(
    Schema.Literals(["all", "matching"]).annotate({
      description:
        "all (default): every visible Task of the Profile, as a full refresh needs. matching: only the Tasks in the groups.",
    }),
  ),
  project_id: Schema.optionalKey(ProjectId),
  tag_id: Schema.optionalKey(TagId),
  ...TaskFilters.fields,
  ...planningClockQuery,
  known_generation: Schema.optionalKey(Schema.String),
  known_seq: Schema.optionalKey(NonnegativeInteger),
  known_day: Schema.optionalKey(CalendarDate),
  known_stamp: Schema.optionalKey(Schema.String),
});
export type CatalogQuery = typeof CatalogQuery.Type;

export const CatalogTask = Schema.Struct({
  ...TaskRead.fields,
  open_blocker_count: Schema.optionalKey(NonnegativeInteger),
});
export type CatalogTask = typeof CatalogTask.Type;
const catalogHead = {
  position: Schema.Struct({
    generation: Schema.String,
    seq: NonnegativeInteger.annotate({
      description: "Includes all Profiles' operations and refused attempts.",
    }),
  }),
  day: CalendarDate,
  stamp: Schema.String.annotate({
    description:
      "Digest of the schema version and the visible Profile identities and timestamps. Send it back as known_stamp.",
  }),
};
export const CatalogChanged = Schema.Struct({
  unchanged: Schema.Literal(false),
  ...catalogHead,
  now: Instant,
  profiles: ProfileList,
  projects: Projects,
  tags: Tags,
  counts: ProfileCatalog.fields.counts.annotate({
    description:
      "Distinct open Tasks per view. Filters, search, Project and Tag never change a count.",
  }),
  view: Schema.Struct({
    name: CatalogViewName,
    groups: Schema.Array(
      Schema.Struct({ name: CatalogGroupName, task_ids: Schema.Array(TaskId) }),
    ),
  }),
  tasks: Schema.Array(CatalogTask),
}).annotate({ identifier: "Catalog" });
export type CatalogChanged = typeof CatalogChanged.Type;

const CatalogUnchanged = Schema.Struct({
  unchanged: Schema.Literal(true),
  ...catalogHead,
}).annotate({ identifier: "CatalogUnchanged" });
export const CatalogReply = Schema.Union([CatalogChanged, CatalogUnchanged]);

export const readProjects = HttpApiEndpoint.get(
  "projects",
  "/profiles/:profile/projects",
  {
    params: profile,
    success: Projects,
    error: scopedErrors,
  },
).middleware(RequestDecoding);

export const readTags = HttpApiEndpoint.get("tags", "/profiles/:profile/tags", {
  params: profile,
  success: Tags,
  error: scopedErrors,
}).middleware(RequestDecoding);

export const readCatalog = HttpApiEndpoint.get(
  "catalog",
  "/profiles/:profile/catalog",
  {
    params: profile,
    query: CatalogQuery,
    success: CatalogReply,
    error: [FilterUsageError, ...scopedErrors, SearchTooBroadResponse],
  },
).middleware(RequestDecoding);

export const readPlanningView = HttpApiEndpoint.get(
  "view",
  "/profiles/:profile/views/:view",
  {
    params: { ...profile, view: PlanningViewName },
    query: planningClockQuery,
    success: PlanningView,
    error: [FilterUsageError, ...scopedErrors],
  },
).middleware(RequestDecoding);
