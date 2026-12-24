import { describeAuthRejection, type RequestOptions } from "@todo/client-core";
import type { AuthRejectionPage } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { useCallback, useEffect, useRef, useState } from "react";
import type { OwnerReadResult } from "../session/session-diagnostics.ts";
import {
  type RefusedAttempts,
  withNewest,
  withOlder,
} from "./auth-rejections-model.ts";
import { formatTimestamp } from "./diagnostics-format.ts";
import {
  DiagnosticsCard,
  SectionHeading,
  SelectableRow,
} from "./diagnostics-pane-primitives.tsx";

export type ReadAuthRejections = (
  query?: { readonly before?: number },
  options?: RequestOptions,
) => Promise<OwnerReadResult<AuthRejectionPage>>;

export function AuthRejectionsList({
  attempts,
  message,
  busy,
  selectedRow,
  onSelectRow,
  onOlder,
}: {
  readonly attempts: RefusedAttempts | undefined;
  readonly message: string | undefined;
  readonly busy: boolean;
  readonly selectedRow: string | null;
  readonly onSelectRow: (rowId: string, event: Event) => void;
  readonly onOlder: () => void;
}) {
  return (
    <DiagnosticsCard>
      <SectionHeading title="Refused access attempts" />
      {message && (
        <p className="diagnostics-empty" role="alert">
          {message}
        </p>
      )}
      {!attempts && !message && (
        <p className="diagnostics-empty" role="status">
          Reading refused attempts…
        </p>
      )}
      {attempts?.rows.length === 0 && (
        <p className="diagnostics-empty">No access attempt was refused.</p>
      )}
      {attempts && attempts.rows.length > 0 && (
        <ul className="diagnostics-rows">
          {attempts.rows.map((row) => {
            const { attempt, reason, who } = describeAuthRejection(row);
            return (
              <SelectableRow
                key={row.seq}
                id={`rejection:${row.seq}`}
                selectedRow={selectedRow}
                onSelectRow={onSelectRow}
                primary={`${attempt}: ${reason}`}
                secondary={`${who} · ${formatTimestamp(row.occurred_at)}`}
                badge="Refused"
                tone="danger"
                details={[
                  ["Who", who],
                  ["Actor ID", row.actor],
                  ["Profile", row.profile ?? "None named"],
                  ["Action", row.action],
                  ["Reason", row.detail],
                  ["Time", row.occurred_at],
                  ["Position", `${row.seq}`],
                ]}
              />
            );
          })}
        </ul>
      )}
      {attempts && attempts.nextBefore !== null && (
        <Button
          type="button"
          className="diagnostics-action"
          disabled={busy}
          onClick={onOlder}
        >
          Show older
        </Button>
      )}
    </DiagnosticsCard>
  );
}

/**
 * Who was refused (M9 c0fb11a1). The Diagnostics poll already counts refused operations, so the list is read again only when
 * that count moves, not at every poll.
 */
export function AuthRejectionsCard({
  read,
  active,
  rejected,
  selectedRow,
  onSelectRow,
}: {
  readonly read: ReadAuthRejections;
  readonly active: boolean;
  readonly rejected: number;
  readonly selectedRow: string | null;
  readonly onSelectRow: (rowId: string, event: Event) => void;
}) {
  const [attempts, setAttempts] = useState<RefusedAttempts>();
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const older = useRef<AbortController>(undefined);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `rejected` is the signal that there is something new to read
  useEffect(() => {
    if (!active) return;
    const cancel = new AbortController();
    void read({}, { signal: cancel.signal }).then((answer) => {
      if (cancel.signal.aborted || answer.kind === "stale") return;
      if (answer.kind !== "ok") return setMessage(answer.message);
      setMessage(undefined);
      setAttempts((shown) => withNewest(shown, answer.value));
    });
    return () => cancel.abort();
  }, [read, active, rejected]);

  useEffect(() => () => older.current?.abort(), []);

  const before = attempts?.nextBefore ?? undefined;
  const showOlder = useCallback(async () => {
    if (before === undefined) return;
    const cancel = new AbortController();
    older.current?.abort();
    older.current = cancel;
    setBusy(true);
    const answer = await read({ before }, { signal: cancel.signal });
    if (cancel.signal.aborted) return;
    setBusy(false);
    if (answer.kind === "stale") return;
    if (answer.kind !== "ok") return setMessage(answer.message);
    setMessage(undefined);
    setAttempts((shown) => shown && withOlder(shown, before, answer.value));
  }, [read, before]);

  return (
    <AuthRejectionsList
      attempts={attempts}
      message={message}
      busy={busy}
      selectedRow={selectedRow}
      onSelectRow={onSelectRow}
      onOlder={() => void showOlder()}
    />
  );
}
