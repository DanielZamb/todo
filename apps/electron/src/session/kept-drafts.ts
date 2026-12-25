import type { QuickAddDraft } from "@todo/contract";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { ProfileId, SessionTask } from "./session-types.ts";

/** What Quick Add sent last, kept until it is known whether the Task was added. */
export type KeptQuickAdd = {
  readonly title: string;
  readonly ignored: readonly string[];
  readonly dependsOn: readonly SessionTask["id"][];
  /** What the server read the title as. */
  readonly parsed: QuickAddDraft | undefined;
  /** `sent` has no answer yet. `unknown` will never have one. `added` was answered when nobody was looking. */
  readonly state: "sent" | "unknown" | "added";
};

/** A draft of the Task editor. The Session holds it and does not look inside. */
type HeldDraft = { readonly base: SessionTask };

/**
 * What somebody wrote in one Profile and has not sent. Each editor draft keeps the Task it started from, and with it
 * the Version that a later Save is checked against.
 */
export type KeptDrafts<Draft extends HeldDraft = HeldDraft> = {
  readonly editors: Map<SessionTask["id"], Draft>;
  /** The Task whose editor was open. */
  opened: SessionTask["id"] | undefined;
  quickAdd: KeptQuickAdd | undefined;
};

/**
 * Holds the drafts of every host and Profile outside the workspace, which goes away when the window reconnects or uses
 * another host. Two hosts can have a Profile with the same id, so the host is part of the key.
 */
export function createDraftKeeper(
  bridge: Pick<DesktopBridge, "state" | "remote">,
) {
  const hosts = new Map<string, Map<ProfileId, KeptDrafts>>();
  /** The name of the host in use, empty for this computer, or undefined while it is not known. */
  let host: string | undefined;
  let changes = 0;

  return {
    connected(name = "") {
      changes++;
      host = name;
    },
    /** The app uses another host, and the window may never connect to it. */
    hostChanged() {
      const change = ++changes;
      host = undefined;
      bridge.remote?.status().then(
        ({ selected }) => {
          if (change === changes) host = selected ?? "";
        },
        () => {},
      );
    },
    forgetProfile(profile: ProfileId) {
      if (host !== undefined) hosts.get(host)?.delete(profile);
    },
    /** Somebody signed out of the host in use, which removes the drafts for it. */
    signedOut() {
      if (host !== undefined) hosts.delete(host);
    },
    /**
     * Another window signed out, or its credential was refused. Only a sign-out removes the stored drafts, so what is
     * still stored tells which of the two it was.
     */
    async credentialGone() {
      const change = changes;
      const profiles = host === undefined ? undefined : hosts.get(host);
      const summaries = await bridge.state
        ?.getDraftSummaries?.()
        .catch(() => undefined);
      if (!profiles || !summaries || change !== changes) return;
      const stored = new Set<string>(
        summaries.map(({ profileId }) => profileId),
      );
      for (const profile of [...profiles.keys()])
        if (!stored.has(profile)) profiles.delete(profile);
    },
    /** What the window itself asks for. The Session passes these on as they are. */
    forWindow: {
      /** What was written in a Profile of the host in use and not sent. */
      draftsFor(profile: ProfileId): KeptDrafts {
        const key = host ?? "";
        const profiles = hosts.get(key) ?? new Map<ProfileId, KeptDrafts>();
        hosts.set(key, profiles);
        const kept = profiles.get(profile) ?? {
          editors: new Map(),
          opened: undefined,
          quickAdd: undefined,
        };
        profiles.set(profile, kept);
        return kept;
      },
      /** Drops the drafts for hosts that were removed: the same name can be another computer later. */
      keepDraftsOf(names: readonly string[]) {
        for (const name of [...hosts.keys()])
          if (name !== "" && !names.includes(name)) hosts.delete(name);
      },
      /** Whether the server in use can read a path of a file on this computer. */
      onThisComputer: () => host === "",
    },
  };
}
