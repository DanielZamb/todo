import type {
  IntentOutcome,
  ProfileSnapshot,
  ProfileSync,
} from "@todo/client-core";
import type { ShellInteraction } from "../shell/interaction.ts";
import type { readHistory } from "./connection.ts";

export type ProfileId = ProfileSnapshot["profile_id"];
export type Profile = Pick<
  ProfileSnapshot["catalog"]["profile"],
  "id" | "name"
>;
export type SignInMethod = "passphrase" | "token";
export type CredentialProgress = "Signing in…" | "Signing out…";
export type Recovery = Extract<IntentOutcome, { kind: "unknown" }>;
export type HistoryTask = NonNullable<Recovery["recovery"]["task"]>;
export type HistoryStatus =
  | { kind: "loading" }
  | { kind: "loaded"; entries: Awaited<ReturnType<typeof readHistory>> }
  | { kind: "failed" };
export type History = HistoryStatus & { task: HistoryTask };
export type View = (
  | { kind: "starting" }
  | {
      kind: "signedOut";
      error?: string;
      busy?: CredentialProgress;
      clearRequired?: boolean;
    }
  | { kind: "unavailable"; error: string; canSignOut: boolean }
  | {
      kind: "choosing";
      profiles: readonly Profile[];
      loading?: boolean;
      error?: string;
    }
  | {
      kind: "profile";
      snapshot: ProfileSnapshot;
      profiles: readonly Profile[];
      recovery?: Recovery;
      history?: History;
      reconnecting: boolean;
      connectionError?: string;
      pending: ReturnType<ProfileSync["getPendingIntents"]>;
      canWrite: boolean;
    }
) & { signingOut?: boolean; signOutError?: string };

export type Receipt = { interaction: ShellInteraction; failed: boolean };

export type RetainedRecovery = {
  profile: ProfileId;
  databaseIdentity: string | undefined;
  result: Recovery;
};

export function visibleRecovery(
  snapshot: ProfileSnapshot,
  recovery: RetainedRecovery | undefined,
  databaseIdentity: string | undefined,
) {
  if (!recovery) return;
  return recovery.profile === snapshot.profile_id &&
    recovery.databaseIdentity !== undefined &&
    recovery.databaseIdentity === databaseIdentity
    ? recovery.result
    : ({
        ...recovery.result,
        recovery: { kind: "history" },
      } satisfies Recovery);
}
