import type {
  IntentOutcome,
  ProfileSnapshot,
  ProfileSync,
  RequestOptions,
  SyncedProfileScope,
  TodoHttpApi,
} from "@todo/client-core";
import type { AttachmentImage } from "@todo/contract";
import type { ShellInteraction } from "../shell/interaction.ts";

export type ProfileId = ProfileSnapshot["profile_id"];
export type Profile = Pick<
  ProfileSnapshot["catalog"]["profile"],
  "id" | "name"
>;
export type SignInMethod = "passphrase" | "token";
export type CredentialProgress = "Signing in…" | "Signing out…";
export type Recovery = Extract<IntentOutcome, { kind: "unknown" }>;
export type HistoryTask = NonNullable<Recovery["recovery"]["task"]>;
export type AttachmentTargetId = Parameters<
  TodoHttpApi["tasks"]["attachmentImage"]
>[0]["params"]["attachment"];
export type SessionInput = {
  input: "keyboard" | "pointer" | "unknown";
  compact: boolean;
};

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

export async function loadFencedAttachmentImage(
  currentView: () => {
    readonly view: View;
    readonly scope: SyncedProfileScope | undefined;
  },
  profile: ProfileId,
  task: HistoryTask,
  attachment: AttachmentTargetId,
  options?: RequestOptions,
): Promise<AttachmentImage | undefined> {
  const before = currentView();
  if (
    before.view.kind !== "profile" ||
    before.view.reconnecting ||
    before.view.signingOut ||
    before.view.snapshot.profile_id !== profile ||
    !before.view.snapshot.tasks.has(task) ||
    !before.scope ||
    before.scope.profile !== profile
  ) {
    return undefined;
  }
  const image = await before.scope.request(
    (api, currentProfile) =>
      api.tasks.attachmentImage({
        params: { profile: currentProfile, task, attachment },
      }),
    options,
  );
  const after = currentView();
  if (
    options?.signal?.aborted ||
    after.view.kind !== "profile" ||
    after.view.reconnecting ||
    after.view.signingOut ||
    after.view.snapshot.profile_id !== profile ||
    after.scope !== before.scope ||
    !after.view.snapshot.tasks.has(task)
  ) {
    return undefined;
  }
  return image;
}

export function visibleRecoveryFor(
  recovery:
    | {
        readonly result: Recovery;
        readonly profile: ProfileId;
        readonly databaseIdentity: string | undefined;
      }
    | undefined,
  snapshot: ProfileSnapshot,
  databaseIdentity: string | undefined,
): Recovery | undefined {
  if (!recovery) return undefined;
  return recovery.profile === snapshot.profile_id &&
    recovery.databaseIdentity !== undefined &&
    recovery.databaseIdentity === databaseIdentity
    ? recovery.result
    : ({
        ...recovery.result,
        recovery: { kind: "history" },
      } satisfies Recovery);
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

export type Receipt = { interaction: ShellInteraction; failed: boolean };
