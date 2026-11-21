import { useLayoutEffect, useRef, useState } from "react";
import type { DesktopSession } from "../App.tsx";
import {
  commitLayout,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import type { Task } from "./commands.ts";
import { taskInteraction } from "./task-write.ts";

type ProfileView = Extract<
  ReturnType<DesktopSession["getView"]>,
  { kind: "profile" }
>;
export type History = NonNullable<ProfileView["history"]>;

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
  const [opened, setOpened] = useState<Task["id"]>();
  const current = useRef<{
    life: AbortController;
    observation?: ShellInteraction;
  }>(null);
  const trigger = useRef<HTMLElement>(null);
  const result = useRef<HTMLElement>(null);
  const returnReceipt = useRef<ShellInteraction>(undefined);
  const allowed = state.canWrite && !state.reconnecting && !state.signingOut;
  const history =
    allowed && opened === target && state.history?.task === opened
      ? state.history
      : undefined;

  useLayoutEffect(() => {
    if (opened && !history) {
      current.current?.life.abort();
      current.current?.observation?.end("superseded");
      current.current = null;
      session.clearHistory(opened);
      setOpened(undefined);
    }
    if (history && history.kind !== "loading" && current.current) {
      result.current?.getBoundingClientRect();
      commitLayout(
        current.current.observation,
        history.kind === "loaded" ? "completed" : "failed",
      );
      current.current = null;
    }
    if (!opened) {
      const button = trigger.current;
      trigger.current = null;
      if (button?.isConnected && !button.matches(":disabled")) button.focus();
      button?.getBoundingClientRect();
      commitLayout(returnReceipt.current);
      returnReceipt.current = undefined;
    }
  }, [history, opened, session]);

  useLayoutEffect(
    () => () => {
      current.current?.life.abort();
      current.current?.observation?.end("superseded");
      returnReceipt.current?.end("superseded");
    },
    [],
  );

  function open(event: Event, button: HTMLElement) {
    if (!target || !allowed || current.current || opened) return;
    const life = new AbortController();
    const observation = taskInteraction(
      profiler,
      { inventory_id: "I15", subtype: "openHistory" },
      event,
    );
    trigger.current = button;
    current.current = { life, observation };
    setOpened(target);
    void session.openHistory(target, {
      ...observation?.request(life.signal),
      signal: life.signal,
    });
  }

  function back(event: Event) {
    if (!opened) return;
    returnReceipt.current = taskInteraction(
      profiler,
      { inventory_id: "I04", subtype: "viewSwitch" },
      event,
    );
    current.current?.life.abort();
    current.current?.observation?.end("superseded");
    current.current = null;
    session.clearHistory(opened);
    setOpened(undefined);
  }

  return { allowed, history, open, back, result };
}
