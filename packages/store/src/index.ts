export {
  type AppendInput,
  type AppendResult,
  type AuthorizedAppendInput,
  type AuthorizedAppendResult,
  append,
} from "./append/append.ts";
export type { TaskCommand } from "./append/command.ts";
export type { AppendObserver } from "./append/observations.ts";
export { type Authority, createAuthority } from "./authority/authority.ts";
export {
  type CredentialCleanupPass,
  nextCredentialExpiry,
  pruneExpiredCredentials,
  runCredentialCleanup,
} from "./authority/cleanup.ts";
export { initializeOwnerAndProfile } from "./authority/initialize.ts";
export type {
  AuthorityOptions,
  AuthRefusal,
  ProfileAccess,
} from "./authority/model.ts";
export type { ProfileGrant } from "./authority/reads.ts";
export { type ResetResult, resetOwnerPassphrase } from "./authority/reset.ts";
export type { SnapshotRefused } from "./authority/snapshots.ts";
export {
  readStorageBytes,
  storageBytesOf,
  treeBytes,
} from "./diagnostics/bytes.ts";
export {
  diagnosticEntityLimit,
  type EntityCount,
  readAttachmentFacts,
  readEntityCounts,
  readTableCounts,
  type TableCount,
} from "./diagnostics/counts.ts";
export {
  diagnosticCredentialLimit,
  readActiveCredentials,
  selectActiveCredentials,
} from "./diagnostics/credentials.ts";
export {
  type DiagnosticFacts,
  readDiagnosticFacts,
  readDiagnosticSample,
} from "./diagnostics/facts.ts";
export {
  diagnosticRecentOperationLimit,
  type RecentOperation,
  readNewestSeq,
  readOperationCounts,
  readOperationsSince,
  readRecentOperations,
} from "./diagnostics/operations.ts";
export {
  diagnosticProfileLimit,
  type NamedProfile,
  readProfileNames,
} from "./diagnostics/profiles.ts";
export {
  type LastReminderFired,
  readLastReminderFired,
  readPendingReminders,
} from "./diagnostics/reminders.ts";
export {
  readSnapshotFacts,
  type SnapshotFacts,
} from "./diagnostics/snapshots.ts";
export type { FeedBatch } from "./feed/batch.ts";
export type { FeedCut } from "./feed/cut.ts";
export type { FeedPosition } from "./feed/position.ts";
export type { FeedDelivery } from "./feed/reads.ts";
export { FeedWake } from "./feed/wake.ts";
export {
  type AttachmentCopyReceipt,
  type FileDigest,
  type MigrateHooks,
  type MigrateOptions,
  type MigrationReceipt,
  MigrationRefusal,
  type MigrationRefusalCode,
  migrateLegacyStore,
  type VerifyOptions,
  verifyMigratedStore,
} from "./migrator/index.ts";
export { openStore } from "./open.ts";
export { readPurgedTaskIds } from "./projection/purged-tasks.ts";
export { readProjects, readTags } from "./projection/task-definitions.ts";
export { materializeTasks } from "./projection/tasks.ts";
export {
  type CatalogKnown,
  materializeCatalogFacts,
} from "./queries/catalog.ts";
export { readTaskList } from "./queries/list-tasks.ts";
export { readTaskShow } from "./queries/show-task.ts";
export { materializeTaskGraph } from "./queries/task-graph.ts";
export { readTaskHistory } from "./queries/task-history.ts";
export { nextScheduledWake } from "./scheduled/next-wake.ts";
export { type DueWork, runDueWork } from "./scheduled/run-due.ts";
export { scheduledWork } from "./scheduled/scheduled-work.ts";
export { runDailySnapshot } from "./snapshots/daily.ts";
export {
  engineSidecarName,
  engineSidecarPath,
  loadPackagedEngine,
  resolveExecutableDir,
} from "./sqlite/engine.ts";
export type { EngineIdentity } from "./sqlite/engine-identity.ts";
export {
  type PublicPosition,
  readPublicPosition,
} from "./sqlite/generation.ts";
export type {
  StorageObservation,
  StorageObserver,
} from "./sqlite/measurements.ts";
export type { ReadCut, Store, StoreOptions } from "./sqlite/store.ts";
