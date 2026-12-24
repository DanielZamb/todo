import {
  ClientFailure,
  type ProfileSnapshot,
  type TaskQueryRow,
} from "@todo/client-core";
import {
  type MutableRefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { DesktopSession } from "../App.tsx";
import {
  commitLayout,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import type { Task } from "./commands.ts";
import {
  listOrder,
  matchDependencyPrefix,
  normalizeDependencyPrefix,
} from "./dependency-choices.ts";
import { projectDrawnCandidates } from "./dependency-dialog-state.ts";
import { dependencyInteraction } from "./task-editor-interactions.ts";
import { taskInteraction } from "./task-write.ts";

export function useDependencySearch({
  session,
  snapshot,
  drawnSnapshot,
  rootId,
  query,
  profiler,
  surface,
  inputEventRef,
}: {
  readonly session: Pick<DesktopSession, "queryTasks">;
  readonly snapshot: ProfileSnapshot;
  readonly drawnSnapshot?: ProfileSnapshot;
  readonly rootId: Task["id"];
  readonly query: string;
  readonly profiler?: ShellProfiler;
  readonly surface: { readonly current: HTMLElement | null };
  readonly inputEventRef: MutableRefObject<Event | undefined>;
}) {
  const drawn = drawnSnapshot ?? snapshot;
  const [candidates, setCandidates] = useState<readonly Task[]>([]);
  const [matches, setMatches] = useState<
    ReadonlyMap<Task["id"], TaskQueryRow["search_matches"]>
  >(new Map());
  const [searchFailure, setSearchFailure] = useState<string>();
  const [, setCommitTick] = useState(0);
  const receipt = useRef<{
    readonly interaction: ShellInteraction;
    readonly outcome: "completed" | "failed";
  } | null>(null);
  const hasSearched = useRef(false);

  const queueReceipt = useCallback(
    (
      interaction: ShellInteraction | undefined,
      outcome: "completed" | "failed",
    ) => {
      if (!interaction) return;
      receipt.current?.interaction.end("superseded");
      receipt.current = { interaction, outcome };
      setCommitTick((count) => count + 1);
    },
    [],
  );

  useLayoutEffect(() => {
    const pending = receipt.current;
    receipt.current = null;
    if (!pending) return;
    surface.current?.getBoundingClientRect();
    commitLayout(pending.interaction, pending.outcome);
  });

  useEffect(
    () => () => {
      receipt.current?.interaction.end("superseded");
      receipt.current = null;
    },
    [],
  );

  useEffect(() => {
    let current = true;
    const triggerEvent = inputEventRef.current;
    inputEventRef.current = undefined;
    const prefix = normalizeDependencyPrefix(query);
    if (prefix !== undefined) {
      hasSearched.current = true;
      const interaction = taskInteraction(
        profiler,
        dependencyInteraction.prefix,
        triggerEvent,
      );
      const found = matchDependencyPrefix(drawn, rootId, prefix);
      setCandidates(found);
      setMatches(new Map());
      setSearchFailure(undefined);
      queueReceipt(interaction, "completed");
      return () => {
        current = false;
        receipt.current?.interaction.end("superseded");
        receipt.current = null;
      };
    }

    const shouldObserveSearch = query.trim().length > 0 || hasSearched.current;
    if (query.trim().length > 0) hasSearched.current = true;
    const life = new AbortController();
    let activeInteraction: ShellInteraction | undefined;

    const run = setTimeout(
      () => {
        if (!current || life.signal.aborted) return;
        activeInteraction = shouldObserveSearch
          ? taskInteraction(
              profiler,
              dependencyInteraction.search,
              triggerEvent,
            )
          : undefined;
        const result = session.queryTasks(
          snapshot,
          {
            view: { kind: "list" },
            ...(query ? { input: { kind: "text", text: query } } : {}),
          },
          {
            ...(activeInteraction?.request(life.signal) ?? {}),
            signal: life.signal,
            lane: "dependency-search",
          },
        );
        if (!result) {
          activeInteraction?.end("superseded");
          activeInteraction = undefined;
          return;
        }
        void result.then(
          (answer) => {
            if (!current || life.signal.aborted) {
              activeInteraction?.end("superseded");
              activeInteraction = undefined;
              return;
            }
            const finished = activeInteraction;
            activeInteraction = undefined;
            if (answer.kind === "list") {
              const projected = projectDrawnCandidates(answer.tasks, drawn);
              setCandidates(
                query.trim() ? projected.tasks : listOrder(projected.tasks),
              );
              setMatches(projected.matches);
              setSearchFailure(undefined);
              queueReceipt(finished, "completed");
            } else if (answer.kind === "too_broad") {
              setSearchFailure(answer.error.message);
              queueReceipt(finished, "failed");
            } else {
              setSearchFailure("Couldn't search Tasks. Try again.");
              queueReceipt(finished, "failed");
            }
          },
          (error: unknown) => {
            if (
              !current ||
              life.signal.aborted ||
              (error instanceof ClientFailure &&
                (error.code === "cancelled" || error.code === "stale_scope"))
            ) {
              activeInteraction?.end("superseded");
              activeInteraction = undefined;
              return;
            }
            const finished = activeInteraction;
            activeInteraction = undefined;
            setSearchFailure("Couldn't search Tasks. Try again.");
            queueReceipt(finished, "failed");
          },
        );
      },
      query ? 250 : 0,
    );

    return () => {
      current = false;
      clearTimeout(run);
      life.abort();
      activeInteraction?.end("superseded");
      receipt.current?.interaction.end("superseded");
      receipt.current = null;
    };
  }, [
    query,
    rootId,
    session,
    snapshot,
    drawn,
    profiler,
    inputEventRef,
    queueReceipt,
  ]);

  return { candidates, matches, searchFailure };
}

/** Tracks pending I21 openDependencies layout receipt until the editor commits the Dependencies section. */
export function useDependencyOpenReceipt(
  profiler: ShellProfiler | undefined,
  surface: { readonly current: HTMLElement | null },
) {
  const receipt = useRef<ShellInteraction | undefined>(undefined);

  useLayoutEffect(() => {
    const pending = receipt.current;
    if (!pending) return;
    receipt.current = undefined;
    surface.current?.getBoundingClientRect();
    commitLayout(pending, "completed");
  });

  useEffect(
    () => () => {
      receipt.current?.end("superseded");
      receipt.current = undefined;
    },
    [],
  );

  return (event: Event | undefined) => {
    receipt.current?.end("superseded");
    receipt.current = taskInteraction(
      profiler,
      dependencyInteraction.openSection,
      event,
    );
  };
}
