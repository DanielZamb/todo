import { Button } from "@ui-sdk/react/button";
import { useLayoutEffect, useRef, useState } from "react";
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
  const [receipt, setReceipt] = useState<{
    outcome: "completed" | "failed";
    observation?: ShellInteraction;
  }>();
  const status = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    if (!receipt) return;
    status.current?.getBoundingClientRect();
    commitLayout(receipt.observation, receipt.outcome);
  }, [receipt]);

  return (
    <span className="task-identity">
      <code>{id}</code>
      <Button
        className="task-id-copy"
        aria-label={`Copy Task id ${id}`}
        onClick={async (event) => {
          const observation = profiler?.startInteraction(
            { inventory_id: "I09", subtype: "copyTaskId" },
            { input_kind: inputKind(event.nativeEvent) },
          );
          try {
            await copyText(id);
            setReceipt({ outcome: "completed", observation });
          } catch {
            setReceipt({ outcome: "failed", observation });
          }
        }}
      >
        <Icon name="copy" />
        Copy
      </Button>
      <span ref={status} role="status">
        {receipt &&
          (receipt.outcome === "completed"
            ? "Task id copied"
            : "Could not copy Task id")}
      </span>
    </span>
  );
}
