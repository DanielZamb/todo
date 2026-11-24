import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { DesktopSession } from "../App.tsx";
import {
  commitLayout,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import type { Task } from "./commands.ts";
import {
  type Access,
  closeView,
  type Effect,
  idle,
  openView,
  reconcile,
  release as releaseTab,
  retryRead,
  type Step,
  tabSettled,
  viewSettled,
  watch as watchTab,
} from "./history-access.ts";
import { historyInteraction } from "./history-interactions.ts";
import { taskInteraction } from "./task-write.ts";

type ProfileView = Extract<
  ReturnType<DesktopSession["getView"]>,
  { kind: "profile" }
>;
export type History = NonNullable<ProfileView["history"]>;

// One read in flight, and the interaction that is waiting for its result to be drawn.
type Read = { life: AbortController; observation?: ShellInteraction };
type Reader = "tab" | "view";

// A Task's History is held once by the session; history-access.ts says who reads it and who clears it (the tab of the
// detail panel and the full view), and this hook carries those steps out and times what they draw.
export function useTaskHistory({
  session,
  profiler,
  state,
  target,
}: {
  session: DesktopSession;
  profiler?: ShellProfiler;
  state: ProfileView;
  target?: Task["id"];
}) {
  const [access, setAccess] = useState<Access>(idle);
  const reads = useRef<Record<Reader, Read | null>>({ tab: null, view: null });
  const trigger = useRef<HTMLElement>(null);
  const result = useRef<HTMLElement>(null);
  const tabResult = useRef<HTMLDivElement>(null);
  const returnReceipt = useRef<ShellInteraction>(undefined);
  const allowed = state.canWrite && !state.reconnecting && !state.signingOut;
  const held = allowed ? state.history : undefined;
  const { opened, watching } = access;
  const history =
    held && opened === target && held.task === opened ? held : undefined;
  const tab =
    held && watching === target && held.task === watching ? held : undefined;
  // What the stable callbacks read: the latest render's access and facts.
  const live = useRef({ access, target, allowed, held });
  live.current = { access, target, allowed, held };

  // Carries out a step: the access it leaves, then its effects. `observe` times the read the step starts.
  const run = useCallback(
    (
      { access: next, effects }: Step,
      observe?: () => ShellInteraction | undefined,
    ) => {
      live.current.access = next;
      setAccess(next);
      for (const effect of effects)
        apply(session, reads.current, effect, observe);
    },
    [session],
  );

  useLayoutEffect(() => {
    if (history && history.kind !== "loading" && reads.current.view) {
      result.current?.getBoundingClientRect();
      commitLayout(
        reads.current.view.observation,
        history.kind === "loaded" ? "completed" : "failed",
      );
      reads.current.view = null;
      run({ access: viewSettled(live.current.access), effects: [] });
    }
    if (tab && tab.kind !== "loading" && reads.current.tab) {
      tabResult.current?.getBoundingClientRect();
      commitLayout(
        reads.current.tab.observation,
        tab.kind === "loaded" ? "completed" : "failed",
      );
      reads.current.tab = null;
      run({ access: tabSettled(live.current.access), effects: [] });
    }
    run(reconcile(live.current.access, { target, allowed, held }));
    if (!opened) {
      const button = trigger.current;
      trigger.current = null;
      if (button?.isConnected && !button.matches(":disabled")) button.focus();
      button?.getBoundingClientRect();
      commitLayout(returnReceipt.current);
      returnReceipt.current = undefined;
    }
  });

  useLayoutEffect(
    () => () => {
      for (const read of [reads.current.view, reads.current.tab]) {
        read?.life.abort();
        read?.observation?.end("superseded");
      }
      returnReceipt.current?.end("superseded");
    },
    [],
  );

  function open(event: Event, button: HTMLElement) {
    const facts = live.current;
    const step = openView(facts.access, facts);
    if (step.access === facts.access) return;
    trigger.current = button;
    const observation = taskInteraction(
      profiler,
      { inventory_id: "I15", subtype: "openHistory" },
      event,
    );
    run(step, () => observation);
    // The view draws entries it did not read (the tab's): its interaction ends when they are drawn.
    reads.current.view ??= {
      life: new AbortController(),
      ...(observation && { observation }),
    };
  }

  function back(event: Event) {
    if (!opened) return;
    returnReceipt.current = taskInteraction(
      profiler,
      { inventory_id: "I04", subtype: "viewSwitch" },
      event,
    );
    const step = closeView(live.current.access);
    if (!step.effects.some(({ type }) => type === "abort")) {
      reads.current.view?.observation?.end("superseded");
      reads.current.view = null;
    }
    run(step);
  }

  // The History tab was chosen for the Task being edited. `event` is the one that chose it, for the interaction.
  const watch = useCallback(
    (event: Event | undefined) => {
      const facts = live.current;
      run(watchTab(facts.access, facts), () =>
        taskInteraction(
          profiler,
          { inventory_id: "I15", subtype: "openHistory" },
          event,
        ),
      );
    },
    [profiler, run],
  );

  const retry = useCallback(
    (event: Event) => {
      const facts = live.current;
      const step = retryRead(facts.access, {
        ...facts,
        failed: facts.held?.kind === "failed",
      });
      if (step.effects.length === 0) return;
      run(step, () =>
        taskInteraction(profiler, historyInteraction.retry, event),
      );
    },
    [profiler, run],
  );

  // Another tab was chosen, or the editor went away.
  const release = useCallback(() => {
    const step = releaseTab(live.current.access);
    if (!step.effects.some(({ type }) => type === "abort")) {
      reads.current.tab?.observation?.end("superseded");
      reads.current.tab = null;
    }
    run(step);
  }, [run]);

  return {
    allowed,
    history,
    open,
    retry,
    back,
    result,
    tab,
    tabResult,
    watch,
    release,
  };
}

function apply(
  session: DesktopSession,
  reads: Record<Reader, Read | null>,
  effect: Effect,
  observe?: () => ShellInteraction | undefined,
) {
  if (effect.type === "clear") {
    session.clearHistory(effect.task);
    return;
  }
  if (effect.type === "abort") {
    const read = reads[effect.reader];
    read?.life.abort();
    read?.observation?.end("superseded");
    reads[effect.reader] = null;
    return;
  }
  const life = new AbortController();
  const observation = effect.for === "retry" ? undefined : observe?.();
  void session.openHistory(effect.task, {
    ...observation?.request(life.signal),
    signal: life.signal,
  });
  reads[effect.for === "view" ? "view" : "tab"] = {
    life,
    ...(observation && { observation }),
  };
}
