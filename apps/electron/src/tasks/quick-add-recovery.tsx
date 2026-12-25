import type { IntentOutcome } from "@todo/client-core";
import type { QuickAddDraft } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { useEffect, useRef, useState } from "react";
import type { KeptDrafts, KeptQuickAdd } from "../session/kept-drafts.ts";
import { idleWriteState, isUncertain, type WriteState } from "./task-write.ts";

/** What a Quick Add line can become, and what it was read as. */
export type QuickAddParsed = {
  readonly source: string;
  readonly draft: QuickAddDraft;
};

/** Remembers the last Quick Add outside the workspace until it is known whether its Task was added. */
export function useKeptQuickAdd(kept: KeptDrafts | undefined) {
  const [held] = useState(() => kept?.quickAdd);
  const lost = held && held.state !== "added" ? held : undefined;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function keep(next: KeptQuickAdd | undefined) {
    if (kept) kept.quickAdd = next;
  }
  return {
    /** The line whose answer never came, for the sheet to start with. */
    lost,
    initialWrite: (lost
      ? { kind: "stale_scope" }
      : idleWriteState) as WriteState,
    /** The answer came while no sheet was there, so the stored text of the line is out of date. */
    addedMeanwhile: held?.state === "added",
    sent: (line: Omit<KeptQuickAdd, "state">) =>
      keep({ ...line, state: "sent" }),
    answered(outcome: IntentOutcome) {
      const line = kept?.quickAdd;
      if (!line) return;
      if (isUncertain(outcome)) keep({ ...line, state: "unknown" });
      else if (outcome.kind === "settled" && !mounted.current)
        keep({ ...line, state: "added" });
      else keep(undefined);
    },
    forget: () => keep(undefined),
  };
}

/** Asks somebody who can look at the list, because Todo cannot tell: adding again by itself could add the Task twice. */
export function LostAddNotice({
  disabled,
  onInList,
  onAddAgain,
}: {
  readonly disabled: boolean;
  readonly onInList: (event: Event) => void;
  readonly onAddAgain: (event: Event) => void;
}) {
  return (
    <div className="quick-parse-error" data-testid="quick-add-lost">
      <p role="alert">
        The answer got lost, so Todo does not know whether this Task was added.
        Look for its title in All tasks.
      </p>
      <Button
        type="button"
        className="shell-control"
        onClick={(event) => onInList(event.nativeEvent)}
      >
        It is in the list
      </Button>
      <Button
        type="button"
        className="shell-control"
        disabled={disabled}
        onClick={(event) => onAddAgain(event.nativeEvent)}
      >
        Add again
      </Button>
    </div>
  );
}

/** A way out while a server takes long to answer. */
export function SlowAnswerNotice({
  stop,
  afterMs = 2000,
}: {
  readonly stop: () => void;
  readonly afterMs?: number;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), afterMs);
    return () => clearTimeout(timer);
  }, [afterMs]);
  return slow ? (
    <div className="quick-parse-error" data-testid="quick-add-slow">
      <p className="quick-wait" role="status">
        The server has not answered yet.
      </p>
      <Button type="button" className="shell-control" onClick={stop}>
        Stop waiting
      </Button>
    </div>
  ) : null;
}
