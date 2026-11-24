import { Button } from "@ui-sdk/react/button";
import { type Ref, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./icons.tsx";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "./interaction.ts";
import "./task-id.css";

export function TaskIdentity({
  id,
  copyText,
  profiler,
}: {
  id: string;
  copyText: (text: string) => Promise<void>;
  profiler?: ShellProfiler;
}) {
  return <TaskId key={id} id={id} copyText={copyText} profiler={profiler} />;
}

function TaskId({
  id,
  copyText,
  profiler,
}: Parameters<typeof TaskIdentity>[0]) {
  const { copy, message, status } = useCopyTaskId({ id, copyText, profiler });
  return (
    <span className="task-identity">
      <code>{id}</code>
      <Button
        className="task-id-copy"
        aria-label={`Copy Task id ${id}`}
        onClick={(event) => {
          void copy(event.nativeEvent);
        }}
      >
        <Icon name="copy" />
        Copy
      </Button>
      <span ref={status} role="status">
        {message}
      </span>
    </span>
  );
}

// Candidate 16's editor record (task-id-copy.tsx, shell.css:1538-1557): the id in
// muted 11px code and a 28px icon-only Copy. The caller owns the copy state, so the
// Task actions menu and this record share one confirmation path.
export function TaskIdRecord({
  id,
  copy,
  message,
  status,
  covered,
}: {
  id: string;
  copy: (event: Event) => Promise<void>;
  message: string | undefined;
  status: Ref<HTMLSpanElement>;
  covered: boolean;
}) {
  return (
    <span className="task-identity task-id-record">
      <code>{id}</code>
      <Button
        className="task-id-copy"
        aria-label={`Copy Task id ${id}`}
        title="Copy Task id"
        onClick={(event) => {
          void copy(event.nativeEvent);
        }}
      >
        <Icon name="copy" />
      </Button>
      <span ref={status} role="status" data-covered={covered || undefined}>
        {message}
      </span>
    </span>
  );
}

export function useCopyTaskId({
  id,
  copyText,
  profiler,
}: Parameters<typeof TaskIdentity>[0]) {
  const list = useCopyListTaskId({ copyText, profiler });
  return {
    copy: (event: Event) => list.copy(id, event),
    status: list.status,
    message: list.messageFor(id),
  };
}

export function useCopyListTaskId({
  copyText,
  profiler,
}: {
  copyText: (text: string) => Promise<void>;
  profiler?: ShellProfiler;
}) {
  const [receipt, setReceipt] = useState<{
    id: string;
    outcome: "completed" | "failed";
    observation?: ShellInteraction;
  }>();
  const status = useRef<HTMLSpanElement>(null);
  const pending = useRef<{
    id: string;
    observation?: ShellInteraction;
  } | null>(null);

  useLayoutEffect(() => {
    if (!receipt) return;
    pending.current = null;
    status.current?.getBoundingClientRect();
    commitLayout(receipt.observation, receipt.outcome);
  }, [receipt]);

  useLayoutEffect(
    () => () => {
      pending.current?.observation?.end("superseded");
      pending.current = null;
    },
    [],
  );

  useEffect(() => {
    if (receipt?.outcome !== "completed") return;
    const timer = setTimeout(() => setReceipt(undefined), 2000);
    return () => clearTimeout(timer);
  }, [receipt]);

  async function copy(id: string, event: Event) {
    pending.current?.observation?.end("superseded");
    const observation = profiler?.startInteraction(
      { inventory_id: "I09", subtype: "copyTaskId" },
      { input_kind: inputKind(event) },
    );
    const request = { id, observation };
    pending.current = request;
    setReceipt(undefined);
    try {
      await copyText(id);
      if (pending.current === request)
        setReceipt({ id, outcome: "completed", observation });
    } catch {
      if (pending.current === request)
        setReceipt({ id, outcome: "failed", observation });
    }
  }

  return {
    copy,
    status,
    activeId: receipt?.id,
    messageFor: (id: string) =>
      receipt?.id === id
        ? receipt.outcome === "completed"
          ? "Task id copied"
          : "Could not copy Task id"
        : undefined,
  };
}
