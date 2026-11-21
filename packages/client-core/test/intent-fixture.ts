import { TaskId, Version } from "@todo/domain";
import {
  DiagnosticActionId,
  DiagnosticRequestId,
  DiagnosticTraceId,
} from "@todo/profiler";
import type { IntentOptions, ProfileSync, TodoHttpApi } from "../src/index.ts";
import { latch } from "./latch.ts";
import { refuse, task } from "./sync-fixture.ts";

export const target = TaskId.make("draft");
export const original = task(target);
export const generation = "G";
export const position = (seq: number) => ({ generation, seq });
export const writeTrace = {
  trace_id: DiagnosticTraceId.make("11111111-1111-4111-8111-111111111111"),
  request_id: DiagnosticRequestId.make("22222222-2222-4222-8222-222222222222"),
  action_id: DiagnosticActionId.make("33333333-3333-4333-8333-333333333333"),
};
export const openingTrace = {
  trace_id: DiagnosticTraceId.make("44444444-4444-4444-8444-444444444444"),
};

export function submit(sync: ProfileSync, options: IntentOptions = {}) {
  const scope = sync.getScope();
  if (!scope) throw new Error("Expected a synced Profile scope");
  return scope.submitIntent(editDraft, { task: target, ...options });
}

export function editDraft(
  api: TodoHttpApi,
  profile: typeof original.profile_id,
) {
  return api.tasks.edit({
    params: { profile, task: target },
    payload: { from_version: Version.make(1), changes: { title: "My draft" } },
  });
}

export function reply(seq: number) {
  return refuse(200, {
    ...original,
    title: "HTTP echo",
    operation_position: position(seq),
  })();
}

export function heldReply() {
  const started = latch<Request>();
  const response = latch<Response>();
  return {
    started: started.promise,
    release: response.resolve,
    serve(request: Request) {
      started.resolve(request);
      return response.promise;
    },
  };
}

export function afterDecode(decoded: Promise<void>) {
  return decoded.then(
    () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
  );
}
