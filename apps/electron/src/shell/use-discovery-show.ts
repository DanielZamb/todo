import { type RefObject, useLayoutEffect, useState } from "react";
import { wideWindowWidth } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { ProfileId } from "../session/session-profiles.ts";
import type { Task } from "../tasks/commands.ts";

type DesktopState = ReturnType<DesktopSession["getView"]>;

import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "./interaction.ts";
import { profileDiscoveryInteraction } from "./profile-lifecycle-interactions.ts";

type PendingDiscoveryShow = {
  readonly interaction: ShellInteraction;
  readonly profileId: ProfileId;
  readonly taskId: Task["id"];
  readonly crossProfile: boolean;
};

export function createDiscoveryShowController(
  profiler: ShellProfiler | undefined,
  compactNow: () => boolean,
) {
  let pending: PendingDiscoveryShow | undefined;

  function takePending() {
    const current = pending;
    pending = undefined;
    return current;
  }

  function supersede() {
    const current = takePending();
    current?.interaction.end("superseded");
  }

  function begin({
    profileId,
    taskId,
    event,
    crossProfile,
  }: {
    readonly profileId: ProfileId;
    readonly taskId: Task["id"];
    readonly event: Event | undefined;
    readonly crossProfile: boolean;
  }) {
    supersede();
    const interaction = profiler?.startInteraction(
      profileDiscoveryInteraction.discoveryShow,
      {
        input_kind: inputKind(event),
        mode: compactNow() ? "compact" : "full",
      },
    );
    if (!interaction) return;
    pending = { interaction, profileId, taskId, crossProfile };
  }

  function settleCrossProfile(state: DesktopState, measureLayout: () => void) {
    if (!pending?.crossProfile) return;
    if (state.kind === "signedOut" || state.kind === "unavailable") {
      supersede();
      return;
    }
    if (state.kind === "choosing" && state.error && !state.loading) {
      const current = takePending();
      if (!current) return;
      measureLayout();
      commitLayout(current.interaction, "failed");
      return;
    }
    if (
      state.kind === "profile" &&
      state.snapshot.profile_id === pending.profileId
    ) {
      const current = takePending();
      if (!current) return;
      measureLayout();
      const found = state.snapshot.tasks.has(current.taskId);
      commitLayout(current.interaction, found ? "completed" : "failed");
    }
  }

  function flushLocal(measureLayout: () => void) {
    if (!pending || pending.crossProfile) return;
    const current = takePending();
    if (!current) return;
    measureLayout();
    commitLayout(current.interaction, "completed");
  }

  function dispose() {
    supersede();
  }

  return {
    begin,
    settleCrossProfile,
    flushLocal,
    supersede,
    dispose,
  };
}

export function useCrossProfileDiscoveryShow(
  profiler: ShellProfiler | undefined,
  state: DesktopState,
  root: RefObject<HTMLElement | null>,
) {
  const [controller] = useState(() =>
    createDiscoveryShowController(
      profiler,
      () => matchMedia(`(width < ${wideWindowWidth}px)`).matches,
    ),
  );

  useLayoutEffect(() => {
    controller.settleCrossProfile(state, () => {
      root.current?.getBoundingClientRect();
    });
  }, [controller, state, root]);

  useLayoutEffect(() => () => controller.dispose(), [controller]);

  return {
    begin: (
      profileId: ProfileId,
      taskId: Task["id"],
      event: Event | undefined,
    ) => controller.begin({ profileId, taskId, event, crossProfile: true }),
    supersede: () => controller.supersede(),
  };
}

export function useLocalDiscoveryShow(
  profiler: ShellProfiler | undefined,
  surface: RefObject<HTMLElement | null>,
) {
  const [controller] = useState(() =>
    createDiscoveryShowController(
      profiler,
      () => matchMedia(`(width < ${wideWindowWidth}px)`).matches,
    ),
  );

  useLayoutEffect(() => {
    controller.flushLocal(() => {
      surface.current?.getBoundingClientRect();
    });
  });

  useLayoutEffect(() => () => controller.dispose(), [controller]);

  return {
    begin: (
      profileId: ProfileId,
      taskId: Task["id"],
      event: Event | undefined,
    ) => controller.begin({ profileId, taskId, event, crossProfile: false }),
    dispose: () => controller.dispose(),
  };
}
