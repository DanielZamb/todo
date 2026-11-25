import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { useEffect, useRef, useState } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { LookupMatch, ProfileId } from "../session/session-profiles.ts";
import type { Task } from "../tasks/commands.ts";
import { commitLayout, inputKind, type ShellProfiler } from "./interaction.ts";
import { discoveryInteraction } from "./profile-lifecycle-interactions.ts";
import {
  formatLookupError,
  validateTaskIdPrefix,
} from "./profile-lifecycle-state.ts";
import "./profile-lifecycle.css";

export type DiscoveryDialogInitialState = {
  readonly query?: string;
  readonly matches?: readonly LookupMatch[];
  readonly expandedKey?: string;
  readonly copiedKey?: string;
  readonly busy?: boolean;
  readonly searched?: boolean;
  readonly error?: string;
  readonly canRetry?: boolean;
};

function matchKey(match: LookupMatch): string {
  return `${match.profile.id}:${match.task_id}`;
}

export function DiscoveryDialog({
  open,
  session,
  bridge,
  profiler,
  canWrite,
  onClose,
  onOpenTask,
  initial,
}: {
  readonly open: boolean;
  readonly session: DesktopSession;
  readonly bridge: Pick<DesktopBridge, "copyText"> &
    Partial<Pick<DesktopBridge, "clipboard">>;
  readonly profiler?: ShellProfiler;
  readonly canWrite: boolean;
  readonly onClose: () => void;
  readonly onOpenTask: (
    profileId: ProfileId,
    taskId: Task["id"],
    event: Event | undefined,
  ) => void;
  readonly initial?: DiscoveryDialogInitialState;
}) {
  const [query, setQuery] = useState(() => initial?.query ?? "");
  const [matches, setMatches] = useState<readonly LookupMatch[]>(
    () => initial?.matches ?? [],
  );
  const [expandedKey, setExpandedKey] = useState<string | undefined>(
    () => initial?.expandedKey,
  );
  const [copiedKey, setCopiedKey] = useState<string | undefined>(
    () => initial?.copiedKey,
  );
  const [busy, setBusy] = useState(() => initial?.busy ?? false);
  const [searched, setSearched] = useState(() => initial?.searched ?? false);
  const [error, setError] = useState<string | undefined>(() => initial?.error);
  const [canRetry, setCanRetry] = useState(() => initial?.canRetry ?? false);

  const mountedRef = useRef(true);
  const controllerRef = useRef<AbortController | null>(null);
  const seededRef = useRef(initial !== undefined);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!open) {
      controllerRef.current?.abort();
      setBusy(false);
      return;
    }
    if (seededRef.current) {
      seededRef.current = false;
      return;
    }
    setQuery("");
    setMatches([]);
    setExpandedKey(undefined);
    setCopiedKey(undefined);
    setSearched(false);
    setError(undefined);
    setCanRetry(false);
  }, [open]);

  async function runSearch(
    rawQuery: string,
    mode: "find" | "retry",
    event: Event | undefined,
  ) {
    if (!canWrite || busy) return;
    const validated = validateTaskIdPrefix(rawQuery);
    if (!validated.ok) {
      setError(validated.error);
      setCanRetry(false);
      return;
    }
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    const interaction = profiler?.startInteraction(
      mode === "retry"
        ? discoveryInteraction.retryLookup
        : discoveryInteraction.findTask,
      { input_kind: inputKind(event) },
    );
    setBusy(true);
    setError(undefined);
    setCanRetry(false);
    setCopiedKey(undefined);

    const res = await session.lookupTasks(validated.prefix, {
      ...interaction?.request(controller.signal),
      signal: controller.signal,
    });
    if (controller.signal.aborted || !mountedRef.current) {
      interaction?.end("superseded");
      return;
    }
    setBusy(false);
    if (res.kind === "aborted") {
      interaction?.end("superseded");
      return;
    }
    if (res.kind !== "ok") {
      setError(formatLookupError(res));
      setCanRetry(
        res.kind === "failed" ||
          res.kind === "offline" ||
          res.kind === "stale_scope" ||
          (res.kind === "refused" && res.status >= 500),
      );
      commitLayout(interaction, "failed");
      return;
    }
    setMatches(res.value);
    setSearched(true);
    setExpandedKey(undefined);
    commitLayout(interaction, "completed");
  }

  function handleQueryChange(next: string, event: Event | undefined) {
    commitLayout(
      profiler?.startInteraction(discoveryInteraction.editLookup, {
        input_kind: inputKind(event),
      }),
      "completed",
    );
    setQuery(next);
    setError(undefined);
    setCanRetry(false);
  }

  function handleDismiss(event: Event | undefined) {
    if (busy) return;
    controllerRef.current?.abort();
    commitLayout(
      profiler?.startInteraction(discoveryInteraction.closeDiscovery, {
        input_kind: inputKind(event),
      }),
      "completed",
    );
    onClose();
  }

  async function handleCopyId(match: LookupMatch, event: Event | undefined) {
    const key = matchKey(match);
    const interaction = profiler?.startInteraction(
      discoveryInteraction.copyDiscovery,
      { input_kind: inputKind(event) },
    );
    try {
      await (bridge.clipboard
        ? bridge.clipboard.copyTaskId(match.task_id)
        : bridge.copyText(match.task_id));
      if (mountedRef.current) setCopiedKey(key);
      commitLayout(interaction, "completed");
    } catch {
      if (mountedRef.current) setError("Could not copy the Task id.");
      commitLayout(interaction, "failed");
    }
  }

  return (
    <Dialog
      open={open}
      dismissible={!busy}
      onOpenChange={(next, details) => {
        if (!next) handleDismiss(details.event);
      }}
    >
      <DialogBackdrop className="profile-dialog-backdrop" />
      <DialogContent className="profile-dialog" data-testid="discovery-dialog">
        <DialogTitle>Find Task across Profiles</DialogTitle>
        <DialogDescription>
          Enter the leading hex prefix of a Task id to search every Profile this
          credential can read.
        </DialogDescription>

        {!canWrite && (
          <div className="profile-dialog-banner" role="status">
            <p>
              Offline (read only): reconnect before searching across Profiles.
            </p>
          </div>
        )}

        <form
          className="profile-dialog-form"
          onSubmit={(event) => {
            event.preventDefault();
            void runSearch(query, "find", event.nativeEvent);
          }}
        >
          <div className="profile-dialog-row">
            <Field className="profile-dialog-grow">
              <FieldLabel>Task id prefix</FieldLabel>
              <Input
                data-testid="discovery-prefix-input"
                placeholder="e.g. a1b2c3"
                value={query}
                disabled={busy}
                onChange={(event) =>
                  handleQueryChange(event.target.value, event.nativeEvent)
                }
              />
            </Field>
            <Button
              type="submit"
              data-variant={matches.length > 0 ? "outline" : "solid"}
              data-testid="discovery-search-submit"
              disabled={!canWrite || busy}
            >
              {busy ? "Searching…" : "Find Task"}
            </Button>
          </div>
        </form>

        {error && (
          <div
            className="profile-dialog-alert"
            role="alert"
            data-testid="discovery-error"
          >
            <p>{error}</p>
            {canRetry && (
              <Button
                type="button"
                data-testid="discovery-retry"
                disabled={!canWrite || busy}
                onClick={(event) =>
                  void runSearch(query, "retry", event.nativeEvent)
                }
              >
                Retry
              </Button>
            )}
          </div>
        )}

        {searched && matches.length === 0 && !error && (
          <p className="profile-dialog-meta" data-testid="discovery-empty">
            No matching Tasks found across accessible Profiles.
          </p>
        )}

        {matches.length > 0 && (
          <ol className="discovery-results" data-testid="discovery-results">
            {matches.map((match) => {
              const key = matchKey(match);
              const expanded = expandedKey === key;
              return (
                <li
                  key={key}
                  className="discovery-row"
                  data-testid="discovery-match"
                >
                  <div className="discovery-row-top">
                    <div className="discovery-row-title">
                      <strong>{match.title}</strong>
                      <span className="profile-dialog-meta">
                        Profile: {match.profile.name}
                        {match.project ? ` · Project: ${match.project}` : ""}
                      </span>
                    </div>
                    <div className="discovery-row-actions">
                      <Button
                        type="button"
                        data-testid="discovery-expand"
                        onClick={(event) => {
                          commitLayout(
                            profiler?.startInteraction(
                              discoveryInteraction.expandDiscovery,
                              { input_kind: inputKind(event.nativeEvent) },
                            ),
                            "completed",
                          );
                          setExpandedKey(expanded ? undefined : key);
                        }}
                      >
                        {expanded ? "Hide details" : "Details"}
                      </Button>
                      <Button
                        type="button"
                        data-testid="discovery-copy"
                        onClick={(event) =>
                          void handleCopyId(match, event.nativeEvent)
                        }
                      >
                        {copiedKey === key ? "Copied" : "Copy id"}
                      </Button>
                      <Button
                        type="button"
                        data-variant="solid"
                        data-testid="discovery-open"
                        onClick={(event) => {
                          commitLayout(
                            profiler?.startInteraction(
                              discoveryInteraction.showDiscoveredTask,
                              { input_kind: inputKind(event.nativeEvent) },
                            ),
                            "completed",
                          );
                          onClose();
                          onOpenTask(
                            match.profile.id,
                            match.task_id,
                            event.nativeEvent,
                          );
                        }}
                      >
                        Open in {match.profile.name}
                      </Button>
                    </div>
                  </div>
                  {expanded && (
                    <div
                      className="discovery-details"
                      data-testid="discovery-details"
                    >
                      <div>
                        Task id:{" "}
                        <code className="profile-mono">{match.task_id}</code>
                      </div>
                      <div>
                        Profile id:{" "}
                        <code className="profile-mono">{match.profile.id}</code>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}

        <footer className="profile-dialog-footer">
          <Button
            type="button"
            data-testid="discovery-close"
            disabled={busy}
            onClick={(event) => handleDismiss(event.nativeEvent)}
          >
            Close
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
