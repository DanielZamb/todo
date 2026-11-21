import { DependencyEdge, ProfileId, TaskId } from "@todo/domain";
import { Schema } from "effect";
import { ProfileCatalog } from "./catalog.ts";
import { SeriesDelta, SeriesRule } from "./series.ts";
import { Cursor, GraphRow, Through, ViewClock, VisibleTask } from "./view.ts";

const cut = {
  profile_id: ProfileId,
  cursor: Cursor,
  through: Through,
  view_clock: ViewClock,
};

const BootstrapFields = Schema.Struct({
  kind: Schema.Literal("bootstrap"),
  ...cut,
  tasks: Schema.Array(VisibleTask),
  dependencies: Schema.Array(DependencyEdge),
  graph: Schema.Array(GraphRow),
  catalog: ProfileCatalog,
  series: Schema.optionalKey(Schema.Array(SeriesRule)),
});

const PatchFields = Schema.Struct({
  kind: Schema.Literal("patch"),
  ...cut,
  predecessor: Cursor,
  tasks: Schema.Struct({
    upserted: Schema.Array(VisibleTask),
    removed: Schema.Array(TaskId),
  }),
  dependencies: Schema.Struct({
    added: Schema.Array(DependencyEdge),
    removed: Schema.Array(DependencyEdge),
  }),
  graph: Schema.Struct({
    upserted: Schema.Array(GraphRow),
    removed: Schema.Array(TaskId),
  }),
  catalog: Schema.optionalKey(ProfileCatalog),
  series: Schema.optionalKey(SeriesDelta),
});

const sameProfile = Schema.makeFilter(
  (envelope: typeof BootstrapFields.Type | typeof PatchFields.Type) => {
    const { profile_id, catalog } = envelope;
    const belongs = (row: { readonly profile_id: ProfileId }) =>
      row.profile_id === profile_id;
    const tasks =
      envelope.kind === "bootstrap" ? envelope.tasks : envelope.tasks.upserted;
    const edgesMatch =
      envelope.kind === "bootstrap"
        ? envelope.dependencies.every(belongs)
        : envelope.dependencies.added.every(belongs) &&
          envelope.dependencies.removed.every(belongs);
    return (
      tasks.every(belongs) &&
      edgesMatch &&
      (catalog === undefined ||
        (catalog.profile.id === profile_id &&
          catalog.projects.every(belongs) &&
          catalog.tags.every(belongs)))
    );
  },
  { message: "Every Profile id must match the envelope's profile_id" },
);

export const Bootstrap = BootstrapFields.check(sameProfile);
export type Bootstrap = typeof Bootstrap.Type;

export const Patch = PatchFields.check(
  sameProfile,
  Schema.makeFilter((patch) => patch.cursor !== patch.predecessor, {
    message: "A Patch must advance the Cursor",
  }),
  Schema.makeFilter(
    (patch) =>
      patch.through.seq > 0 ||
      (patch.catalog !== undefined &&
        patch.tasks.upserted.length === 0 &&
        patch.tasks.removed.length === 0 &&
        patch.dependencies.added.length === 0 &&
        patch.dependencies.removed.length === 0 &&
        patch.graph.upserted.length === 0 &&
        patch.graph.removed.length === 0 &&
        (patch.series === undefined ||
          (patch.series.upserted.length === 0 &&
            patch.series.removed.length === 0))),
    {
      message:
        "A Patch at position zero requires a rollover Catalog and empty changes",
    },
  ),
);
export type Patch = typeof Patch.Type;

export const ResetReason = Schema.Literals([
  "generation_changed",
  "replay_expired",
  "cursor_invalid",
  "scope_changed",
]);
export type ResetReason = typeof ResetReason.Type;

export const Reset = Schema.Struct({
  kind: Schema.Literal("reset"),
  reason: ResetReason,
});
export type Reset = typeof Reset.Type;

export const SyncEnvelope = Schema.Union([Bootstrap, Patch, Reset]);
export type SyncEnvelope = typeof SyncEnvelope.Type;
