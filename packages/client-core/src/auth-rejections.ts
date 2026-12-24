import type { AuthRejection } from "@todo/contract";

const reasons: Readonly<Record<AuthRejection["detail"], string>> = {
  invalid_request: "Invalid request",
  owner_exists: "An Owner already exists",
  invalid_passphrase: "Wrong passphrase",
  invalid_credential: "Unknown credential",
  expired: "Expired credential",
  revoked: "Revoked credential",
  profile_scope: "Credential is for another Profile",
  write_scope: "Read-only credential",
  owner_required: "Owner session required",
  profile_deleted: "The Profile was deleted",
  sign_in_locked: "Sign-in locked",
  sign_in_busy: "Too many sign-ins at once",
};

const actions: Readonly<Record<AuthRejection["action"], string>> = {
  setupOwner: "Set up Owner",
  signIn: "Sign in",
  signOut: "Sign out",
  authenticate: "Authenticate",
  issueToken: "Create Token",
  listTokens: "List Tokens",
  revokeToken: "Revoke Token",
  read: "Read",
  append: "Write",
  revert: "Revert",
  mutate: "Write",
  startSeries: "Start Series",
  finishTask: "Finish Task",
  cleanupExpired: "Clean up credentials",
  deleteProfile: "Delete Profile",
  resetPassphrase: "Reset passphrase",
};

const actors: Readonly<Record<AuthRejection["actor_kind"], string>> = {
  session: "Owner session",
  token: "Token",
  owner: "Owner",
  scheduler: "Scheduler",
  anonymous: "Unknown caller",
  unknown: "Not recorded",
};

/** What a refused attempt says to a person: what was tried, why it was refused and who tried it. */
export function describeAuthRejection(
  rejection: Pick<
    AuthRejection,
    "action" | "detail" | "actor_kind" | "actor_label"
  >,
) {
  const who = actors[rejection.actor_kind];
  return {
    attempt: actions[rejection.action],
    reason: reasons[rejection.detail],
    who: rejection.actor_label ? `${who} ${rejection.actor_label}` : who,
  };
}
