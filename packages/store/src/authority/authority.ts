import {
  type AuthorizedAppendInput,
  appendAuthorized,
} from "../append/append.ts";
import { appendAttachmentBatch } from "../append/attachment-batch.ts";
import { appendAttachment } from "../append/attachments.ts";
import { appendBatchEdit } from "../append/batch-edit.ts";
import {
  appendDependencyBatch,
  type DependencyBatch,
} from "../append/dependency-batch.ts";
import { appendImport } from "../append/import.ts";
import type { AppendObserver } from "../append/observations.ts";
import {
  appendProfileDeletion,
  type ProfileDeletionOptions,
} from "../append/profile-deletion.ts";
import { appendPurge } from "../append/purge.ts";
import { rejectTaskValidation } from "../append/reject-validation.ts";
import { appendRevert } from "../append/revert.ts";
import { appendTransfer } from "../append/transfer.ts";
import { feedReads } from "../feed/reads.ts";
import { attachmentFilesOf, type Store } from "../sqlite/store.ts";
import { diagnosticsOperations } from "./diagnostics.ts";
import type { AuthorityOptions, ProfileAccess } from "./model.ts";
import { ownerOperations } from "./owner.ts";
import { profileDiscovery } from "./profile-discovery.ts";
import { profileGrants } from "./profile-grants.ts";
import { profileReads } from "./reads.ts";
import { authorizationSpans } from "./resolve.ts";
import { signInFor } from "./sign-in.ts";
import { snapshotOperations } from "./snapshots.ts";
import { taskLookup } from "./task-lookup.ts";

export function createAuthority(store: Store, options: AuthorityOptions = {}) {
  const now = options.now ?? Date.now;
  const signIn = signInFor(store, now, options.onCredentialIssued);
  const grants = profileGrants();
  const files = attachmentFilesOf(store);
  return {
    ...ownerOperations(store, now, options.observe, options.onCredentialIssued),
    ...diagnosticsOperations(store, now, options.observe),
    ...snapshotOperations(store, now, options.observe),
    ...profileReads(store, now, grants, files, options.observe),
    listProfiles: profileDiscovery(store, now, options.observe),
    lookupTasks: taskLookup(store, now, options.observe),
    feed: feedReads(store, grants, now, options.observe),
    async signIn(passphrase: string) {
      if (!options.observe) return signIn(passphrase);
      const spans = authorizationSpans(options.observe);
      const start_ms = performance.now();
      let outcome: "completed" | "refused" | "failed" = "failed";
      try {
        const result = await signIn(passphrase);
        outcome = result.kind === "issued" ? "completed" : "refused";
        return result;
      } finally {
        spans.collect?.({
          stage: "authentication",
          start_ms,
          duration_ms: performance.now() - start_ms,
          outcome,
        });
        spans.deliver();
      }
    },
    append: (input: AuthorizedAppendInput, wake?: () => void | Promise<void>) =>
      appendAuthorized(store, input, options, wake),
    appendTransfer: (
      target: Parameters<typeof appendTransfer>[1],
      operation: Parameters<typeof appendTransfer>[2],
      input: Parameters<typeof appendTransfer>[3],
      observe?: AppendObserver,
      wake?: () => void,
    ) =>
      appendTransfer(store, target, operation, input, options, observe, wake),
    appendPurge: (
      target: Parameters<typeof appendPurge>[1],
      input: Parameters<typeof appendPurge>[2],
      observe?: AppendObserver,
      wake?: () => void,
    ) => appendPurge(store, target, input, options, observe, wake),
    deleteProfile: (
      access: ProfileAccess,
      input: ProfileDeletionOptions,
      observe?: AppendObserver,
      wake?: () => void | Promise<void>,
    ) => appendProfileDeletion(store, access, input, options, observe, wake),
    appendRevert: (
      target: Parameters<typeof appendRevert>[1],
      input: Parameters<typeof appendRevert>[2],
      observe?: AppendObserver,
      wake?: () => void,
    ) => appendRevert(store, target, input, options, observe, wake),
    appendBatchEdit: (
      access: ProfileAccess,
      input: Parameters<typeof appendBatchEdit>[2],
      observe?: AppendObserver,
      wake?: () => void | Promise<void>,
    ) => appendBatchEdit(store, access, input, options, observe, wake),
    appendImport: (
      access: ProfileAccess,
      input: Parameters<typeof appendImport>[2],
      observe?: AppendObserver,
      wake?: () => void | Promise<void>,
    ) => appendImport(store, access, input, options, observe, wake),
    appendDependencyBatch: (
      access: ProfileAccess,
      input: DependencyBatch,
      observe?: AppendObserver,
      wake?: () => void,
    ) => appendDependencyBatch(store, access, input, options, observe, wake),
    appendAttachment: (
      target: Parameters<typeof appendAttachment>[2],
      command: Parameters<typeof appendAttachment>[3],
      observe?: AppendObserver,
      wake?: () => void | Promise<void>,
    ) =>
      appendAttachment(store, files, target, command, options, observe, wake),
    appendAttachmentBatch: (
      access: ProfileAccess,
      input: Parameters<typeof appendAttachmentBatch>[2],
      observe?: AppendObserver,
      wake?: () => void | Promise<void>,
    ) => appendAttachmentBatch(store, access, input, options, observe, wake),
    rejectTaskValidation: (
      access: Parameters<typeof rejectTaskValidation>[1],
      attempt: Parameters<typeof rejectTaskValidation>[2],
    ) => rejectTaskValidation(store, access, attempt, options),
  };
}

export type Authority = ReturnType<typeof createAuthority>;
