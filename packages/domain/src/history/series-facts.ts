import type { Series } from "../entities/series.ts";

export type SeriesChange = {
  readonly before: Series | null;
  readonly after: Series | null;
};

type SeriesEvent =
  | { readonly kind: "TaskCreated"; readonly series: Series | null }
  | {
      readonly kind: "TaskEdited";
      readonly series_before: Series | null;
      readonly series_after: Series | null;
    }
  | { readonly kind: "TaskReverted"; readonly series: readonly SeriesChange[] }
  | {
      readonly kind: "TaskHistoryRedacted";
      readonly replay: { readonly series: readonly SeriesChange[] };
    };

export function seriesChanges(event: SeriesEvent): readonly SeriesChange[] {
  switch (event.kind) {
    case "TaskCreated":
      return event.series ? [{ before: null, after: event.series }] : [];
    case "TaskEdited":
      return event.series_before || event.series_after
        ? [{ before: event.series_before, after: event.series_after }]
        : [];
    case "TaskReverted":
      return event.series;
    case "TaskHistoryRedacted":
      return event.replay.series;
  }
}
