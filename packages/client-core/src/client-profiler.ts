import {
  DiagnosticActionId,
  type DiagnosticEvent,
  type DiagnosticEventOf,
  type DiagnosticMetadata,
  DiagnosticObservation,
  type DiagnosticOutcome,
  DiagnosticRequestId,
  type DiagnosticRunIdentity,
  DiagnosticSpanId,
  DiagnosticTraceId,
  decodeDiagnosticEvent,
  decodeSpanSample,
  type InteractionCategory,
  type RenderStage,
  type SpanSample,
} from "@todo/profiler";
import type {
  RequestObserver,
  RequestOptions,
  RequestTrace,
  SpanObserver,
} from "./observation.ts";

type Run = typeof DiagnosticRunIdentity.Type;
type InteractionContext = Pick<Run, "input_kind" | "mode" | "workload">;
type Outcome = typeof DiagnosticOutcome.Type;
type ModelPublication = Pick<
  DiagnosticEventOf<"model.published">,
  "generation" | "visible_rows" | "total_rows"
>;
const endpointStages = [
  "layout_complete",
  "paint_opportunity",
  "presented_frame",
  "stdout_drain",
] as const satisfies readonly (typeof RenderStage.Type)[];
const renderedOutcomes =
  DiagnosticObservation.members[0].fields.outcome.literals;
type Result = Pick<DiagnosticEventOf<"ui.result.committed">, "correct"> & {
  readonly outcome: Extract<
    DiagnosticObservation,
    { kind: "rendered" }
  >["outcome"];
  readonly render_stage: (typeof endpointStages)[number];
};
type OwnedStage = Extract<
  SpanSample["stage"],
  "sync_bootstrap" | "sync_patch" | "sync_reset" | "server_start"
>;
type OwnedTrace = Required<Pick<RequestTrace, "trace_id" | "action_id">>;
type OwnedRequestTrace = OwnedTrace &
  Required<Pick<RequestTrace, "request_id">>;
type EventOwner = {
  readonly run: Run;
  readonly category: InteractionCategory;
  readonly inputSpan: typeof DiagnosticSpanId.Type;
  readonly trace: OwnedTrace;
};
const unknownCategory = {
  inventory_id: "unknown",
  subtype: "unknown",
} as const;

export type ClientProfilerOptions = {
  readonly run: Run;
  readonly observe: (event: DiagnosticEvent) => void;
  readonly now?: () => number;
};

/** One producer per run and process role. Pass the captured Interaction to each callback. */
export function createClientProfiler({
  run,
  observe,
  now = () => performance.now(),
}: ClientProfilerOptions) {
  let sequence = 0;
  const active = new Map<RequestTrace["trace_id"], EventOwner>();

  function timestamp() {
    try {
      const time = now();
      if (Number.isFinite(time) && time >= 0) return time;
    } catch {
      // An unavailable clock leaves an observation gap.
    }
  }

  function emit(
    payload: object,
    joins: RequestTrace | undefined,
    owner?: EventOwner,
    time = timestamp(),
    spanId?: typeof DiagnosticSpanId.Type,
  ) {
    if (time === undefined) return;
    try {
      const span_id = spanId ?? DiagnosticSpanId.make(crypto.randomUUID());
      const decoded = decodeDiagnosticEvent({
        ...(owner?.run ?? run),
        schema_version: 1,
        category: owner?.category ?? unknownCategory,
        sequence: ++sequence,
        monotonic_ms: time,
        clock_unit: "ms",
        trace_id:
          joins?.trace_id ?? DiagnosticTraceId.make(crypto.randomUUID()),
        span_id,
        ...(joins?.action_id === undefined
          ? {}
          : { action_id: joins.action_id }),
        ...(joins?.request_id === undefined
          ? {}
          : { request_id: joins.request_id }),
        ...(owner && span_id !== owner.inputSpan
          ? { parent_span_id: owner.inputSpan }
          : {}),
        ...payload,
      });
      if (decoded.kind === "known") {
        const delivered = observe(decoded.event);
        if (delivered !== undefined)
          void Promise.resolve(delivered).catch(() => {});
      }
    } catch {
      // Diagnostics cannot replace application work.
    }
  }

  const observeSpan: SpanObserver = (raw, joins) => {
    const sample = decodeSpanSample(raw);
    if (sample._tag === "None") return;
    const owner = joins && active.get(joins.trace_id);
    emit(
      { ...sample.value, name: "span.finished" },
      joins,
      owner?.trace.action_id === joins?.action_id ? owner : undefined,
    );
  };

  /** A request's own events join an Interaction by the same rule as a Span: its trace and action ids must be the owner's. */
  const observeRequest: RequestObserver = (event, joins) => {
    const owner = active.get(joins.trace_id);
    emit(
      event,
      joins,
      owner?.trace.action_id === joins.action_id ? owner : undefined,
    );
  };

  function startInteraction(
    category: InteractionCategory,
    context: Partial<InteractionContext> = {},
  ) {
    const input = timestamp();
    const inputSpan = DiagnosticSpanId.make(crypto.randomUUID());
    const trace = {
      trace_id: DiagnosticTraceId.make(crypto.randomUUID()),
      action_id: DiagnosticActionId.make(crypto.randomUUID()),
    };
    const owner = {
      run: {
        ...run,
        input_kind: context.input_kind ?? run.input_kind,
        mode: context.mode ?? run.mode,
        workload: context.workload ?? run.workload,
      },
      category: { ...category },
      inputSpan,
      trace,
    };
    let ended = false;
    let committed = false;
    active.set(trace.trace_id, owner);
    if (input !== undefined)
      emit({ name: "ui.input.observed" }, trace, owner, input, inputSpan);

    return {
      request(
        signal?: AbortSignal,
      ): RequestOptions & { readonly trace: OwnedRequestTrace } {
        return {
          ...(signal === undefined ? {} : { signal }),
          trace: {
            ...trace,
            request_id: DiagnosticRequestId.make(crypto.randomUUID()),
          },
        };
      },
      /** Only for work the adapter starts and observes itself. */
      startSpan(stage: OwnedStage) {
        const start = timestamp();
        let finished = false;
        return (
          outcome: Outcome,
          metadata?: typeof DiagnosticMetadata.Type,
        ) => {
          if (finished) return;
          finished = true;
          const time = timestamp();
          if (start === undefined || time === undefined) return;
          emit(
            {
              name: "span.finished",
              stage,
              start_ms: start,
              duration_ms: time - start,
              outcome,
              ...(metadata === undefined ? {} : { metadata }),
            },
            trace,
            owner,
            time,
          );
        };
      },
      /** The generation here is the adapter's publication ordinal. */
      modelPublished({
        generation,
        visible_rows,
        total_rows,
      }: ModelPublication) {
        if (ended || committed) return;
        emit(
          { name: "model.published", generation, visible_rows, total_rows },
          trace,
          owner,
        );
      },
      resultCommitted({ correct, outcome, render_stage }: Result) {
        if (
          ended ||
          committed ||
          !endpointStages.includes(render_stage) ||
          !renderedOutcomes.includes(outcome)
        )
          return;
        committed = true;
        active.delete(trace.trace_id);
        const time = timestamp();
        if (input === undefined || time === undefined) return;
        emit(
          {
            name: "ui.result.committed",
            correct,
            outcome,
            render_stage,
            duration_ms: time - input,
          },
          trace,
          owner,
          time,
        );
      },
      end(outcome: Outcome) {
        if (ended) return;
        ended = true;
        active.delete(trace.trace_id);
        const time = timestamp();
        if (input === undefined || time === undefined) return;
        emit(
          { name: "ui.action.ended", outcome, duration_ms: time - input },
          trace,
          owner,
          time,
        );
      },
    };
  }

  return { startInteraction, observeSpan, observeRequest };
}
