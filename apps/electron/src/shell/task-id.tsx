import { Button } from "@ui-sdk/react/button";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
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

export function useCopyTaskId({
  id,
  copyText,
  profiler,
}: Parameters<typeof TaskIdentity>[0]) {
  const [receipt, setReceipt] = useState<{
    outcome: "completed" | "failed";
    observation?: ShellInteraction;
  }>();
  const status = useRef<HTMLSpanElement>(null);
  const pending = useRef<{ observation?: ShellInteraction } | null>(null);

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

  async function copy(event: Event) {
    pending.current?.observation?.end("superseded");
    const observation = profiler?.startInteraction(
      { inventory_id: "I09", subtype: "copyTaskId" },
      { input_kind: inputKind(event) },
    );
    const request = { observation };
    pending.current = request;
    setReceipt(undefined);
    try {
      await copyText(id);
      if (pending.current === request)
        setReceipt({ outcome: "completed", observation });
    } catch {
      if (pending.current === request)
        setReceipt({ outcome: "failed", observation });
    }
  }

  return {
    copy,
    status,
    message:
      receipt &&
      (receipt.outcome === "completed"
        ? "Task id copied"
        : "Could not copy Task id"),
  };
}
