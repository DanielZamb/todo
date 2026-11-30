import {
  type ProfileSnapshot,
  type ProfileSync,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import type { Bootstrap } from "@todo/contract";
import type {
  DesktopBridge,
  DesktopPersistedCursorState,
} from "../../desktop/bridge.ts";
import type { ProfileId } from "./session-types.ts";

/** Serializes a live ProfileSnapshot into the plain IPC cursor-state payload. */
export function serializeSnapshotToCursorState(
  snapshot: ProfileSnapshot,
): DesktopPersistedCursorState {
  return {
    cursor: snapshot.cursor,
    generation: snapshot.through.generation,
    through: snapshot.through,
    viewClock: snapshot.view_clock,
    materializedView: {
      profile_id: snapshot.profile_id,
      cursor: snapshot.cursor,
      through: snapshot.through,
      view_clock: snapshot.view_clock,
      tasks: [...snapshot.tasks.values()],
      dependencies: [...snapshot.dependencies.values()],
      graph: [...snapshot.graph.values()],
      catalog: snapshot.catalog,
      series: [...snapshot.series.values()],
    },
  };
}

/** Coordinates main-process snapshot and cursor persistence for a Desktop session. */
export function createSessionStatePersistence(
  bridge: Pick<DesktopBridge, "state">,
  debounceMs = 250,
) {
  const stateBridge = bridge.state;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingSnapshot: ProfileSnapshot | undefined;
  let lastRemembered: ProfileId | undefined;

  function cancelPending() {
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    pendingSnapshot = undefined;
  }

  function flushPending() {
    const next = pendingSnapshot;
    saveTimer = undefined;
    pendingSnapshot = undefined;
    if (!next || !stateBridge) return;
    void stateBridge
      .saveSnapshot(next.profile_id, serializeSnapshotToCursorState(next))
      .catch(() => {});
  }

  function rememberLastProfile(profileId: ProfileId) {
    lastRemembered = profileId;
    if (!stateBridge?.setLastProfileId) return;
    void stateBridge.setLastProfileId(profileId).catch(() => {});
  }

  return {
    enabled: Boolean(stateBridge),
    async loadLastProfileId(): Promise<string | undefined> {
      if (!stateBridge?.getLastProfileId) return undefined;
      try {
        const id = await stateBridge.getLastProfileId();
        return typeof id === "string" && id.length > 0 ? id : undefined;
      } catch {
        return undefined;
      }
    },
    rememberLastProfile,
    async loadInitialSnapshot(
      profileId: ProfileId,
    ): Promise<ProfileSnapshot | undefined> {
      if (!stateBridge) return undefined;
      try {
        const view = await stateBridge.getInitialSnapshot(profileId);
        if (!view || view.profile_id !== profileId) return undefined;
        return profileSnapshotFromBootstrap({
          kind: "bootstrap",
          ...view,
        } as unknown as Bootstrap);
      } catch {
        return undefined;
      }
    },
    scheduleSave(snapshot: ProfileSnapshot) {
      if (snapshot.profile_id !== lastRemembered) {
        rememberLastProfile(snapshot.profile_id);
      }
      if (!stateBridge) return;
      pendingSnapshot = snapshot;
      if (saveTimer !== undefined) clearTimeout(saveTimer);
      saveTimer = setTimeout(flushPending, debounceMs);
    },
    startSyncWithInitial(
      profileId: ProfileId,
      isCurrent: () => boolean,
      start: (
        initialSnapshot: ProfileSnapshot | undefined,
      ) => ProfileSync | undefined,
    ) {
      if (!stateBridge) {
        start(undefined);
        return;
      }
      void this.loadInitialSnapshot(profileId).then((initialSnapshot) => {
        if (isCurrent()) start(initialSnapshot);
      });
    },
    cancelPending,
    flushPending,
    clearProfile(profileId: ProfileId) {
      if (lastRemembered === profileId) lastRemembered = undefined;
      if (pendingSnapshot?.profile_id === profileId) cancelPending();
      if (!stateBridge) return;
      void stateBridge.clearProfile(profileId).catch(() => {});
    },
  };
}
