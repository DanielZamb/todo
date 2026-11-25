export interface BatchDescriptor {
  readonly batchId: string;
  readonly scenarioId: string;
  readonly scriptPath: string;
  readonly rows: readonly string[];
}

export const M71_OFFER8_BATCHES: readonly BatchDescriptor[] = [
  {
    batchId: "batch1-system-auth-openapi",
    scenarioId: "http-m71-system-auth-openapi",
    scriptPath: "harness/scripts/m71-batch1-system-auth-openapi.ts",
    rows: [
      "http.operation.signin.signin",
      "http.operation.system.health",
      "http.openapi.serving",
    ],
  },
  {
    batchId: "batch2-reads-and-tasks-edges",
    scenarioId: "http-m71-reads-and-tasks-edges",
    scriptPath: "harness/scripts/m71-batch2-reads-tasks-edges.ts",
    rows: [
      "http.conflict-null.create",
      "http.conflict-null.createseries",
      "http.dependency.no-op-version",
      "http.operation.reads.catalog",
      "http.operation.reads.history",
      "http.operation.reads.view",
      "http.operation.tasks.create",
      "http.operation.tasks.delete",
      "http.operation.tasks.list",
      "http.operation.tasks.show",
      "http.operation.tasks.transition",
      "http.task-version.reads-history.200.item.event.after",
      "http.task-version.reads-history.200.item.event.before",
      "http.task-version.reads-history.200.item.event.details.witness.details.blockers.item",
      "http.task-version.reads-history.200.item.event.details.witness.details.done-dependents.item",
      "http.task-version.reads-history.200.item.event.next-occurrences.item",
      "http.task-version.reads-history.200.item.event.replay.tasks.item.after",
      "http.task-version.reads-history.200.item.event.replay.tasks.item.before",
      "http.task-version.reads-history.200.item.event.task",
      "http.task-version.reads-history.200.item.event.tasks.item.after",
      "http.task-version.reads-history.200.item.event.tasks.item.before",
    ],
  },
  {
    batchId: "batch3-payload-boundaries",
    scenarioId: "http-m71-payload-boundaries",
    scriptPath: "harness/scripts/m71-batch3-payload-boundaries.ts",
    rows: [
      "http.operation.tasks.uploadattachment",
      "http.request-body.limit",
    ],
  },
  {
    batchId: "batch4-snapshots-and-reload",
    scenarioId: "http-m71-snapshots-and-reload",
    scriptPath: "harness/scripts/m71-batch4-snapshots-reload.ts",
    rows: [
      "http.operation.snapshots.create",
      "http.operation.snapshots.list",
      "http.operation.snapshots.prune",
      "http.operation.snapshots.restore",
      "http.operation.snapshots.show",
      "sse.frame.reload",
      "sse.replay.generation",
      "sse.scope.null-profile",
    ],
  },
  {
    batchId: "batch5-sse-events-scope-reminders",
    scenarioId: "http-m71-sse-events-and-scope",
    scriptPath: "harness/scripts/m71-batch5-sse-events-scope-reminders.ts",
    rows: [
      "http.operation.changes.stream",
      "sse.event.attachmentadded",
      "sse.event.attachmentremoved",
      "sse.event.dependencyadded",
      "sse.event.dependencyremoved",
      "sse.event.reminderfired",
      "sse.event.taskcancelled",
      "sse.event.taskcompleted",
      "sse.event.taskcreated",
      "sse.event.taskdeleted",
      "sse.event.taskedited",
      "sse.event.taskhistoryredacted",
      "sse.event.taskmovedin",
      "sse.event.taskmovedout",
      "sse.event.taskreopened",
      "sse.event.taskreverted",
      "sse.raw-task-version",
      "sse.replay.filtered-cursor",
      "sse.replay.last-event-id",
      "sse.replay.terminal",
      "sse.scope.absent-profile",
      "sse.scope.committed-only",
      "sse.scope.purge-redaction",
      "sse.scope.rejected-attempts",
      "sse.scope.subscription",
    ],
  },
  {
    batchId: "batch6-profiler-and-server-cli",
    scenarioId: "http-m71-profiler-and-server-cli",
    scriptPath: "harness/scripts/m71-batch6-profiler-server-cli.ts",
    rows: [
      "http.operation.profiler.compare",
      "http.operation.profiler.export",
      "http.operation.profiler.ingest",
      "http.operation.profiler.runs",
      "http.operation.profiler.show",
      "cli.server.serve",
      "cli.server.usage",
      "cli.server.version",
    ],
  },
];

export const M71_OFFER8_ROWS: readonly string[] = M71_OFFER8_BATCHES.flatMap(
  (batch) => batch.rows,
);
