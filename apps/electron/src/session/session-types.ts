import type {
  IntentOutcome,
  ProfileSnapshot,
  ProfileSync,
  RequestOptions,
  SyncedProfileScope,
} from "@todo/client-core";
import type { InteractionCategory } from "@todo/profiler";
import type { ShellInteraction, ShellProfiler } from "../shell/interaction.ts";

export function startSessionInteraction(
  profiler: ShellProfiler | undefined,
  previous: ShellInteraction | undefined,
  category?: InteractionCategory,
  event?: { input: "keyboard" | "pointer" | "unknown"; compact: boolean },
) {
  previous?.end("superseded");
  return (
    category &&
    profiler?.startInteraction(category, {
      ...(event
        ? {
            input_kind: event.input,
            mode: event.compact ? "compact" : "full",
          }
        : {}),
    })
  );
}

export function canSettleHistory(
  view: View,
  request: History,
  aborted: boolean | undefined,
): view is Extract<View, { kind: "profile" }> {
  return (
    view.kind === "profile" &&
    view.history === request &&
    !view.reconnecting &&
    !aborted
  );
}

export type ProfileId = ProfileSnapshot["profile_id"];
export type Profile = Pick<
  ProfileSnapshot["catalog"]["profile"],
  "id" | "name"
>;
export type SignInMethod = "passphrase" | "token";
export type CredentialProgress = "Signing in…" | "Signing out…";
export type Recovery = Extract<IntentOutcome, { kind: "unknown" }>;
export type HistoryTask = NonNullable<Recovery["recovery"]["task"]>;

export function readHistory(
  scope: SyncedProfileScope,
  task: HistoryTask,
  options?: RequestOptions,
) {
  return scope.request(
    (api, profile) => api.reads.history({ params: { profile, task } }),
    options,
  );
}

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

export type StoredRecovery = {
  readonly result: Recovery;
  readonly profile: ProfileId;
  readonly databaseIdentity: string | undefined;
};

export function resolveVisibleRecovery(
  recovery: StoredRecovery | undefined,
  snapshot: ProfileSnapshot,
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

export type Receipt = { interaction: ShellInteraction; failed: boolean };
