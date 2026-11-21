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

type Display =
  | { readonly kind: "rows"; readonly result: CatalogSearchResult }
  | {
      readonly kind: "message";
      readonly outcome: "refused" | "failed";
      readonly message: string;
    };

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
  query: TaskQuery & { view: Extract<TaskQuery["view"], { kind: "catalog" }> };
  run: QueryCatalog;
  takeInteraction: () => ShellInteraction | undefined;
}) {
  const [publication, setPublication] = useState<{
    snapshot: ProfileSnapshot;
    query: typeof query;
    value: Display;
    rows: CatalogSearchResult | undefined;
    observation: ShellInteraction | undefined;
  }>();
  const generation = useRef(0);
  const layout = useRef<HTMLDivElement>(null);
  const lastRows = useRef<{
    snapshot: ProfileSnapshot;
    view: typeof query.view.name;
    result: CatalogSearchResult;
  }>(undefined);

  useEffect(() => {
    const life = new AbortController();
    const observation = takeInteraction();
    function publish(value: Display) {
      if (life.signal.aborted) return;
      if (value.kind === "rows")
        lastRows.current = {
          snapshot,
          view: query.view.name,
          result: value.result,
        };
      const previous = lastRows.current;
      const rows =
        previous?.snapshot === snapshot && previous.view === query.view.name
          ? previous.result
          : undefined;
      observation?.modelPublished({
        generation: ++generation.current,
        visible_rows: rows?.tasks.length ?? 0,
        total_rows: rows?.tasks.length ?? 0,
      });
      setPublication({
        snapshot,
        query,
        value,
        rows,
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

  const sameView =
    publication?.snapshot === snapshot &&
    publication.query.view.name === query.view.name;
  const current =
    sameView && publication?.query === query ? publication : undefined;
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
    rows: sameView ? publication?.rows : undefined,
    pending: current === undefined,
    message: current?.value.kind === "message" ? current.value : undefined,
  };
}
