import { SnapshotId, SnapshotManifest } from "@todo/domain";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import {
  CreateSnapshot,
  SnapshotDryRun,
  SnapshotList,
  SnapshotPruneReport,
  SnapshotRestoreReport,
} from "../snapshot/wire.ts";
import {
  Forbidden,
  InternalError,
  InvalidTaskInput,
  NotFound,
  QueryRejected,
} from "./errors.ts";
import { Authorization, RequestDecoding } from "./middleware.ts";

const target = { snapshot: SnapshotId };
const administration = [
  QueryRejected,
  Forbidden,
  InvalidTaskInput,
  InternalError,
];
const lookup = [
  QueryRejected,
  Forbidden,
  NotFound,
  InvalidTaskInput,
  InternalError,
];

/** Owner Snapshots: whole-database copies the Owner lists and restores. */
export const Snapshots = HttpApiGroup.make("snapshots")
  .add(
    HttpApiEndpoint.get("list", "/snapshots", {
      success: SnapshotList,
      error: administration,
    }),
    HttpApiEndpoint.post("create", "/snapshots", {
      payload: CreateSnapshot,
      success: SnapshotManifest,
      error: administration,
    }).middleware(RequestDecoding),
    HttpApiEndpoint.get("show", "/snapshots/:snapshot", {
      params: target,
      success: SnapshotManifest,
      error: lookup,
    }).middleware(RequestDecoding),
    HttpApiEndpoint.post("restore", "/snapshots/:snapshot/restore", {
      params: target,
      payload: SnapshotDryRun,
      success: SnapshotRestoreReport,
      error: lookup,
    }).middleware(RequestDecoding),
    HttpApiEndpoint.post("prune", "/snapshots/prune", {
      payload: SnapshotDryRun,
      success: SnapshotPruneReport,
      error: administration,
    }).middleware(RequestDecoding),
  )
  .middleware(Authorization);
