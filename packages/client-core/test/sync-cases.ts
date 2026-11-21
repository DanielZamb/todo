import {
  eofAndNetwork,
  incompatible,
  invalidCursor,
  purgeAndRestore,
  restartCoverage,
  revokeOnReconnect,
  uncertainAuth,
} from "./sync-recovery-cases.ts";
import {
  advanceAndRollover,
  rejectForeign,
  rejectTombstone,
  replay,
  traceOpeningOnly,
  writeOnSubscribedScope,
} from "./sync-replay-cases.ts";
import {
  cancelLateSelection,
  deletedProfile,
  fenceLateRead,
  singleDeletionProbe,
} from "./sync-scope-cases.ts";

export const syncCases = {
  replay,
  advanceAndRollover,
  writeOnSubscribedScope,
  traceOpeningOnly,
  rejectForeign,
  rejectTombstone,
  purgeAndRestore,
  restartCoverage,
  invalidCursor,
  eofAndNetwork,
  revokeOnReconnect,
  uncertainAuth,
  incompatible,
  deletedProfile,
  singleDeletionProbe,
  cancelLateSelection,
  fenceLateRead,
};
