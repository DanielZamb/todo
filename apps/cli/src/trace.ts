import { randomUUID } from "node:crypto";
import { channel } from "node:diagnostics_channel";
import {
  createClientProfiler,
  type RequestTrace,
  type SpanObserver,
} from "@todo/client-core";
import { CONTRACT_ID } from "@todo/contract";
import {
  DiagnosticActionId,
  DiagnosticRequestId,
  DiagnosticRunId,
  DiagnosticTraceId,
  decodeSpanSample,
  InteractionCategory,
  interactionCategories,
  type SpanSample,
} from "@todo/profiler";
import { Option, Schema } from "effect";
import { commandNames } from "./command-names.ts";

const spans = channel("todo.cli.span");
const interactions = channel("todo.cli.interaction");
type Result = "completed" | "refused" | "conflicted" | "failed";

/**
 * The Diagnostics category of a registered command, from the vocabulary's client categories C01 to C08 (the first whose subtypes name
 * it). The `C` filter leaves out the interface categories I01 to I30, which share words with commands: `cancel` and `reopen` are
 * subtypes of I12 and `revert` of I15, and the first match would name the wrong category. A word that is not a registered command
 * (`parse` and `completion` have none, and `--help` and `--version` start nothing) has none.
 */
export function cliCategory(command: string | undefined) {
  if (command === undefined || !commandNames.includes(command))
    return Option.none();
  const inventory = interactionCategories.find(
    ({ id, subtypes }) =>
      id.startsWith("C") && subtypes.some((subtype) => subtype === command),
  );
  return Schema.decodeUnknownOption(InteractionCategory)({
    inventory_id: inventory?.id,
    subtype: command,
  });
}

export function cliTrace(command?: string, build = "dev") {
  const category = cliCategory(command);
  const profiler = createClientProfiler({
    run: {
      run_id: DiagnosticRunId.make(randomUUID()),
      process_role: "cli",
      build_id: build,
      contract_id: CONTRACT_ID,
      input_kind: "command",
      mode: "terminal",
      workload: "unknown",
    },
    observe: (event) => {
      interactions.publish(event);
    },
  });
  const interaction = Option.isSome(category)
    ? profiler.startInteraction(category.value)
    : undefined;
  const owned = interaction?.request().trace;
  const trace_id = owned?.trace_id ?? DiagnosticTraceId.make(randomUUID());
  const action_id = owned?.action_id ?? DiagnosticActionId.make(randomUUID());
  const observe: SpanObserver = (span, joins) => {
    spans.publish({ span, trace: joins });
    if (interaction) profiler.observeSpan(span, joins);
  };
  function start(stage: SpanSample["stage"]) {
    const start_ms = performance.now();
    return (outcome: Result) => {
      const result = decodeSpanSample({
        stage,
        start_ms,
        duration_ms: performance.now() - start_ms,
        outcome,
      });
      if (result._tag === "Some")
        observe(result.value, { trace_id, action_id });
    };
  }
  return {
    observe,
    request(signal?: AbortSignal): {
      trace: RequestTrace;
      signal?: AbortSignal;
    } {
      return {
        ...(signal && { signal }),
        trace: {
          trace_id,
          action_id,
          request_id: DiagnosticRequestId.make(randomUUID()),
        },
      };
    },
    drained(outcome: Result) {
      interaction?.resultCommitted({
        correct: outcome !== "failed",
        outcome,
        render_stage: "stdout_drain",
      });
      interaction?.end(outcome);
    },
    end(outcome: Result) {
      interaction?.end(outcome);
    },
    start,
    measure<A>(stage: SpanSample["stage"], run: () => A) {
      const finish = start(stage);
      try {
        const value = run();
        finish("completed");
        return value;
      } catch (error) {
        finish("failed");
        throw error;
      }
    },
  };
}
