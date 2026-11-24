import {
  ClientFailure,
  type ProfileSnapshot,
  type TaskQuery,
  type TaskQueryOptions,
  type TaskQueryResult,
} from "@todo/client-core";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ShellInteraction } from "../shell/interaction.ts";

export type CatalogSearchResult = Extract<TaskQueryResult, { kind: "catalog" }>;

export type QueryCatalog = (
  snapshot: ProfileSnapshot,
  query: TaskQuery,
  options: TaskQueryOptions,
) => Promise<TaskQueryResult> | undefined;

export type Display =
  | { readonly kind: "rows"; readonly result: CatalogSearchResult }
  | {
      readonly kind: "message";
      readonly outcome: "refused" | "failed";
      readonly message: string;
    };

export type CatalogQuery = TaskQuery & {
  readonly view: Extract<TaskQuery["view"], { kind: "catalog" }>;
};

export type RetainedRows = {
  readonly rows: CatalogSearchResult;
  readonly rowsSnapshot: ProfileSnapshot;
  readonly rowsQuery: CatalogQuery;
};

export type SearchPublication = {
  readonly snapshot: ProfileSnapshot;
  readonly query: CatalogQuery;
  readonly value: Display;
  readonly retained: RetainedRows | undefined;
  readonly observation: ShellInteraction | undefined;
};

export function retainRows(
  previous: RetainedRows | undefined,
  snapshot: ProfileSnapshot,
  query: CatalogQuery,
): RetainedRows | undefined {
  if (
    previous !== undefined &&
    previous.rowsSnapshot.profile_id === snapshot.profile_id &&
    previous.rowsSnapshot.through.generation === snapshot.through.generation &&
    previous.rowsQuery.view.name === query.view.name
  )
    return previous;
  return undefined;
}

export function searchViewState(
  publication: SearchPublication | undefined,
  snapshot: ProfileSnapshot,
  query: CatalogQuery,
) {
  const current =
    publication !== undefined &&
    publication.snapshot === snapshot &&
    publication.query === query
      ? publication
      : undefined;
  const retained = retainRows(publication?.retained, snapshot, query);
  return {
    current,
    rows: retained?.rows,
    rowsSnapshot: retained?.rowsSnapshot,
    rowsQuery: retained?.rowsQuery,
    pending: current === undefined,
    message: current?.value.kind === "message" ? current.value : undefined,
  };
}

function display(result: TaskQueryResult): Display {
  switch (result.kind) {
    case "catalog":
      return { kind: "rows", result };
    case "too_broad":
      return {
        kind: "message",
        outcome: "refused",
        message: result.error.message,
      };
    case "invalid_filter": {
      const words = result.errors
        .map(({ word }) => JSON.stringify(word))
        .join(", ");
      return {
        kind: "message",
        outcome: "refused",
        message: `Complete or correct the filter words ${words}.`,
      };
    }
    case "list":
      return {
        kind: "message",
        outcome: "failed",
        message: "The Todo Profile did not return a Catalog.",
      };
  }
}

export function useSearchResults({
  snapshot,
  query,
  run,
  takeInteraction,
}: {
  snapshot: ProfileSnapshot;
  query: CatalogQuery;
  run: QueryCatalog;
  takeInteraction: () => ShellInteraction | undefined;
}) {
  const [publication, setPublication] = useState<SearchPublication>();
  const generation = useRef(0);
  const layout = useRef<HTMLDivElement>(null);
  const lastRows = useRef<RetainedRows>(undefined);

  useEffect(() => {
    const life = new AbortController();
    const observation = takeInteraction();
    function publish(value: Display) {
      if (life.signal.aborted) return;
      if (value.kind === "rows")
        lastRows.current = {
          rows: value.result,
          rowsSnapshot: snapshot,
          rowsQuery: query,
        };
      const retained = retainRows(lastRows.current, snapshot, query);
      lastRows.current = retained;
      observation?.modelPublished({
        generation: ++generation.current,
        visible_rows: retained?.rows.tasks.length ?? 0,
        total_rows: retained?.rows.tasks.length ?? 0,
      });
      setPublication({
        snapshot,
        query,
        value,
        retained,
        observation,
      });
    }

    void (async () => {
      try {
        const operation = run(snapshot, query, {
          ...observation?.request(life.signal),
          signal: life.signal,
          publish: (result) => publish(display(result)),
        });
        if (operation === undefined) {
          observation?.end("superseded");
          return;
        }
        await operation;
      } catch (error) {
        if (life.signal.aborted) return;
        if (error instanceof ClientFailure && error.code === "cancelled") {
          observation?.end("superseded");
          return;
        }
        publish({
          kind: "message",
          outcome:
            error instanceof ClientFailure && error.exitCode === 2
              ? "refused"
              : "failed",
          message:
            error instanceof ClientFailure
              ? error.message
              : "Could not search Tasks.",
        });
      }
    })();

    return () => {
      life.abort();
      observation?.end("superseded");
    };
  }, [snapshot, query, run, takeInteraction]);

  const state = searchViewState(publication, snapshot, query);
  const { current } = state;
  useLayoutEffect(() => {
    const observation = current?.observation;
    if (!observation) return;
    if (!layout.current?.getClientRects().length) {
      observation.end("unavailable");
      return;
    }
    layout.current.getBoundingClientRect();
    const outcome =
      current.value.kind === "message" ? current.value.outcome : "completed";
    observation.resultCommitted({
      correct: outcome !== "failed",
      outcome,
      render_stage: "layout_complete",
    });
    observation.end(outcome);
  }, [current]);

  return {
    layout,
    rows: state.rows,
    rowsSnapshot: state.rowsSnapshot,
    rowsQuery: state.rowsQuery,
    pending: state.pending,
    message: state.message,
  };
}
