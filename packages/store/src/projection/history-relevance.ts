import type { OpLogEntry } from "@todo/domain/history";

const textAt = (value: string, path: string) =>
  `CASE WHEN json_type(${value}, '${path}') = 'text'
    THEN json_extract(${value}, '${path}') END`;
const scalars = (...paths: string[]) =>
  paths.map((path) => `SELECT ${textAt("op.event", path)} AS task_id`);
const arrayObjects = (array: string, ...fields: string[]) =>
  fields.map(
    (field) => `SELECT ${textAt("member.value", field)} AS task_id
      FROM json_each(op.event, '${array}') AS member
      WHERE member.type = 'object'`,
  );

const pair = scalars("$.before.id", "$.after.id");
const edges = (path: string) => [
  ...arrayObjects(`${path}.added`, "$.dependent_id", "$.blocker_id"),
  ...arrayObjects(`${path}.removed`, "$.dependent_id", "$.blocker_id"),
];
const successor = [...pair, ...arrayObjects("$.next_occurrences", "$.id")];

const receivedDependent = textAt("violation.value", "$.received.dependent_id");
const receivedBlocker = textAt("violation.value", "$.received.blocker_id");
const received = [receivedDependent, receivedBlocker].map(
  (endpoint) => `SELECT ${endpoint} AS task_id
    FROM json_each(op.event, '$.violations') AS violation
    WHERE CASE WHEN violation.type = 'object'
      THEN ${receivedDependent} <> '' AND ${receivedBlocker} <> '' END`,
);

// Candidate 15 store/history-reads.ts:13–55.
const relevance = {
  TaskCreated: [...scalars("$.task.id"), ...edges("$.dependencies")],
  TaskEdited: pair,
  TaskCompleted: successor,
  TaskCancelled: successor,
  TaskReopened: pair,
  TaskDeleted: [...pair, ...edges("$.dependencies")],
  TaskPurged: [...scalars("$.before.id"), ...edges("$.dependencies")],
  TaskReverted: [
    ...arrayObjects("$.tasks", "$.before.id", "$.after.id"),
    ...edges("$.dependencies"),
  ],
  TaskMovedOut: [...scalars("$.task.id"), ...edges("$.dependencies")],
  TaskMovedIn: scalars("$.task.id"),
  AttachmentAdded: pair,
  AttachmentRemoved: pair,
  DependencyAdded: scalars("$.dependent_id", "$.blocker_id"),
  DependencyRemoved: scalars("$.dependent_id", "$.blocker_id"),
  ReminderFired: scalars("$.task_id"),
  TaskAttemptRejected: [...scalars("$.task_id"), ...received],
  AuthChanged: [],
  AuthAttemptRejected: [],
  ProfileDeleted: [],
  ProfileDeletionRejected: [],
  DatabaseRestored: [],
  TaskHistoryRedacted: [
    "SELECT value AS task_id FROM json_each(op.event, '$.task_ids') WHERE type = 'text'",
    ...arrayObjects("$.replay.tasks", "$.before.id", "$.after.id"),
    ...edges("$.replay.dependencies"),
  ],
} satisfies Record<OpLogEntry["event"]["kind"], readonly string[]>;

const relevantIds = `CASE json_extract(op.event, '$.kind')
  ${Object.entries(relevance)
    .filter(([, selectors]) => selectors.length > 0)
    .map(
      ([kind, selectors]) => `WHEN '${kind}' THEN (
        SELECT json_group_array(DISTINCT task_id) FROM (
          ${selectors.join("\nUNION ALL\n")}
        ) WHERE task_id <> ''
      )`,
    )
    .join("\n")}
  END`;

export function insertHistoryKeys(operations: string) {
  return `INSERT INTO task_history(profile, task_id, seq)
    SELECT op.profile, ids.value, op.seq
    FROM (${operations}) AS op
    CROSS JOIN json_each(${relevantIds}) AS ids
    WHERE op.profile IS NOT NULL;`;
}
