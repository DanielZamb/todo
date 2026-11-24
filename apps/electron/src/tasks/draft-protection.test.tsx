import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import {
  ClientFailure,
  type IntentOutcome,
  ruleDraft,
} from "@todo/client-core";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { Task } from "./commands.ts";
import {
  draftProtectionSaveState,
  draftSaveErrorMessage,
  needsDraftProtection,
} from "./draft-protection-state.ts";
import { draftProtectionInteraction } from "./task-editor-field-interactions.ts";
import { draftValues, type EditorDraft } from "./task-editor-state.ts";
import { fixtureTask } from "./task-fixture.ts";

type HookInstance = {
  states: unknown[];
  refs: Array<{ current: unknown }>;
  callbacks: Array<{ fn: unknown; deps: readonly unknown[] | undefined }>;
  effects: Array<{
    deps: readonly unknown[] | undefined;
    cleanup: (() => void) | undefined;
  }>;
};

let hookCtx: {
  inst: HookInstance;
  stateIdx: number;
  refIdx: number;
  cbIdx: number;
  effIdx: number;
  rerender: () => void;
} | null = null;

function sameDeps(
  prev: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined,
): boolean {
  if (!prev || !next) return false;
  if (prev.length !== next.length) return false;
  return prev.every((item, i) => Object.is(item, next[i]));
}

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const delegate = {
    state: actual.useState,
    ref: actual.useRef,
    callback: actual.useCallback,
    effect: actual.useEffect,
  };
  return {
    ...actual,
    useState: (initial: unknown) => {
      if (!hookCtx) return delegate.state(initial);
      const ctx = hookCtx;
      const idx = ctx.stateIdx++;
      if (!(idx in ctx.inst.states)) {
        ctx.inst.states[idx] =
          typeof initial === "function"
            ? (initial as () => unknown)()
            : initial;
      }
      const setState = (updater: unknown) => {
        const prev = ctx.inst.states[idx];
        const next =
          typeof updater === "function"
            ? (updater as (v: unknown) => unknown)(prev)
            : updater;
        if (!Object.is(prev, next)) {
          ctx.inst.states[idx] = next;
          ctx.rerender();
        }
      };
      return [ctx.inst.states[idx], setState];
    },
    useRef: (initial: unknown) => {
      if (!hookCtx) return delegate.ref(initial);
      const ctx = hookCtx;
      const idx = ctx.refIdx++;
      ctx.inst.refs[idx] ??= { current: initial };
      return ctx.inst.refs[idx];
    },
    useCallback: (fn: unknown, deps?: readonly unknown[]) => {
      if (!hookCtx) return delegate.callback(fn as never, deps ?? []);
      const ctx = hookCtx;
      const idx = ctx.cbIdx++;
      const existing = ctx.inst.callbacks[idx];
      if (existing && sameDeps(existing.deps, deps)) return existing.fn;
      ctx.inst.callbacks[idx] = { fn, deps };
      return fn;
    },
    useEffect: (
      effect: () => undefined | (() => void),
      deps?: readonly unknown[],
    ) => {
      if (!hookCtx) return delegate.effect(effect, deps);
      const ctx = hookCtx;
      const idx = ctx.effIdx++;
      const prev = ctx.inst.effects[idx];
      if (!prev || !sameDeps(prev.deps, deps)) {
        prev?.cleanup?.();
        const cleanup = effect();
        ctx.inst.effects[idx] = {
          deps,
          cleanup: typeof cleanup === "function" ? cleanup : undefined,
        };
      }
    },
  };
});

const { DraftProtectionDialog } = await import("./draft-protection-dialog.tsx");
const { useDraftProtection } = await import("./use-draft-protection.ts");

const previousMatchMedia = globalThis.matchMedia;
beforeAll(() => {
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;
});
afterAll(() => {
  globalThis.matchMedia = previousMatchMedia;
});

function runHook<Args, Result>(
  hook: (args: Args) => Result,
  initialArgs: Args,
) {
  const inst: HookInstance = {
    states: [],
    refs: [],
    callbacks: [],
    effects: [],
  };
  let args = initialArgs;
  let result!: Result;
  let rendering = false;
  let dirty = false;

  function render(nextArgs = args) {
    args = nextArgs;
    if (rendering) {
      dirty = true;
      return result;
    }
    rendering = true;
    const prev = hookCtx;
    try {
      do {
        dirty = false;
        hookCtx = {
          inst,
          stateIdx: 0,
          refIdx: 0,
          cbIdx: 0,
          effIdx: 0,
          rerender: () => {
            dirty = true;
            if (!rendering) render(args);
          },
        };
        result = hook(args);
      } while (dirty);
    } finally {
      hookCtx = prev;
      rendering = false;
    }
    return result;
  }

  function unmount() {
    for (const eff of inst.effects) eff.cleanup?.();
  }

  render(initialArgs);
  return {
    get current() {
      return result;
    },
    rerender: render,
    unmount,
  };
}

type Started = {
  readonly category: {
    readonly inventory_id: string;
    readonly subtype: string;
  };
  readonly committed: Array<{ readonly outcome?: string }>;
  readonly ended: string[];
};

function createTestProfiler(): {
  readonly profiler: ShellProfiler;
  readonly started: Started[];
} {
  const started: Started[] = [];
  const profiler = {
    startInteraction(category: {
      readonly inventory_id: string;
      readonly subtype: string;
    }) {
      const entry: Started = { category, committed: [], ended: [] };
      started.push(entry);
      return {
        request: () => ({
          trace: {
            trace_id: "trace-1" as never,
            action_id: "action-1" as never,
            request_id: "req-1" as never,
          },
        }),
        startSpan: () => () => {},
        modelPublished: () => {},
        resultCommitted: (res: { readonly outcome?: string }) =>
          entry.committed.push(res),
        end: (reason: string) => entry.ended.push(reason),
      };
    },
    observeSpan: () => {},
    observeRequest: () => {},
  } as unknown as ShellProfiler;
  return { profiler, started };
}

const task1 = fixtureTask({
  id: "task-1" as Task["id"],
  version: 2 as Task["version"],
  title: "Drafted report",
});

const dirtyDraft: EditorDraft = {
  base: task1,
  values: { ...draftValues(task1), title: "Edited title" },
};

it("bypasses prompt for clean drafts and opens prompt on dirty navigation (I10 draftNavigate)", () => {
  const { profiler, started } = createTestProfiler();
  const cleared: Task["id"][] = [];
  const hook = runHook(useDraftProtection, {
    session: { submitTaskIntent: () => undefined },
    profileId: task1.profile_id,
    canWrite: true,
    profiler,
    onClearParked: (id: Task["id"]) => cleared.push(id),
  });

  // Clean draft: proceeds immediately with zero I10 events.
  let proceeded = 0;
  hook.current.guardNavigation(
    { kind: "task", targetId: "task-2", label: "Next task" },
    new Event("click"),
    () => {
      proceeded += 1;
    },
  );
  expect(proceeded).toBe(1);
  expect(hook.current.prompt).toBeUndefined();
  expect(started).toHaveLength(0);

  // Dirty draft: opens prompt and holds navigation.
  hook.current.setDirtyDraft(dirtyDraft);
  hook.current.guardNavigation(
    { kind: "task", targetId: "task-2", label: "Next task" },
    new Event("click"),
    () => {
      proceeded += 1;
    },
  );
  expect(proceeded).toBe(1);
  expect(hook.current.prompt?.target.targetId).toBe("task-2");
  expect(started.map((s) => s.category)).toEqual([
    draftProtectionInteraction.navigate,
  ]);
  expect(started[0]?.ended).toEqual(["completed"]);
  hook.unmount();
});

it("saves at draft.base.version on draftSave (I10 draftSave) and clears parked draft before continuing", async () => {
  const { profiler, started } = createTestProfiler();
  const submitted: Array<{ call: unknown; task?: string }> = [];
  const cleared: Task["id"][] = [];
  let resolveWrite!: (outcome: {
    readonly kind: "settled";
    readonly operation_position: {
      readonly generation: "initial";
      readonly seq: 1;
    };
  }) => void;

  const hook = runHook(useDraftProtection, {
    session: {
      submitTaskIntent: (_profile, call, options) => {
        const calls: Array<{
          payload: { from_version: number; changes: object };
        }> = [];
        call(
          {
            tasks: {
              edit: (input: {
                payload: { from_version: number; changes: object };
              }) => {
                calls.push(input);
                return Promise.resolve();
              },
            },
          } as never,
          task1.profile_id,
        );
        submitted.push({ call: calls[0], task: options?.task });
        return {
          id: 1,
          result: new Promise((resolve) => {
            resolveWrite = resolve;
          }),
        };
      },
    },
    profileId: task1.profile_id,
    canWrite: true,
    profiler,
    onClearParked: (id: Task["id"]) => cleared.push(id),
  });

  hook.current.setDirtyDraft(dirtyDraft);
  let proceeded = 0;
  hook.current.guardNavigation(
    { kind: "profile", targetId: "work-2", label: "Personal" },
    new Event("click"),
    () => {
      proceeded += 1;
    },
  );

  const pendingSave = hook.current.saveAndContinue(new Event("click"));
  expect(hook.current.prompt?.saving).toBe(true);
  expect(submitted[0]).toEqual({
    call: {
      params: { profile: task1.profile_id, task: task1.id },
      payload: { from_version: 2, changes: { title: "Edited title" } },
    },
    task: task1.id,
  });

  resolveWrite({
    kind: "settled",
    operation_position: { generation: "initial", seq: 1 },
  });
  await pendingSave;

  expect(proceeded).toBe(1);
  expect(cleared).toEqual([task1.id]);
  expect(hook.current.prompt).toBeUndefined();
  expect(started.map((s) => s.category)).toEqual([
    draftProtectionInteraction.navigate,
    draftProtectionInteraction.save,
  ]);
  expect(started[1]?.ended).toEqual(["completed"]);
  hook.unmount();
});

it("keeps prompt and draft on 409 Conflict / failed / unknown / stale_scope / undefined intent without calling proceed", async () => {
  const outcomes: readonly IntentOutcome[] = [
    {
      kind: "refused",
      reason: "conflict",
      current: fixtureTask({ ...task1, version: 5 as Task["version"] }),
      refusal: {} as never,
    },
    {
      kind: "failed",
      error: new ClientFailure(
        { code: "server_required", exitCode: 1 },
        "Network failure",
      ),
    },
    {
      kind: "unknown",
      code: "write_outcome_unknown",
      reason: "Timed out",
      recovery: { kind: "history" },
    },
    {
      kind: "stale_scope",
    },
  ];

  for (const outcome of outcomes) {
    const { profiler, started } = createTestProfiler();
    const cleared: Task["id"][] = [];
    const hook = runHook(useDraftProtection, {
      session: {
        submitTaskIntent: () => ({
          id: 1,
          result: Promise.resolve(outcome),
        }),
      },
      profileId: task1.profile_id,
      canWrite: true,
      profiler,
      onClearParked: (id: Task["id"]) => cleared.push(id),
    });

    hook.current.setDirtyDraft(dirtyDraft);
    let proceeded = 0;
    hook.current.guardNavigation(
      { kind: "task", targetId: "task-2", label: "Other" },
      new Event("click"),
      () => {
        proceeded += 1;
      },
    );
    await hook.current.saveAndContinue(new Event("click"));

    expect(proceeded).toBe(0);
    expect(cleared).toEqual([]);
    expect(hook.current.prompt?.saving).toBe(false);
    expect(hook.current.prompt?.error).toBe(draftSaveErrorMessage(outcome));
    expect(hook.current.prompt?.draft).toBe(dirtyDraft);
    expect(started.at(-1)?.ended).toEqual(["failed"]);
    hook.unmount();
  }

  // Also test when session.submitTaskIntent returns undefined (stale scope pre-send).
  const { profiler, started } = createTestProfiler();
  const hook = runHook(useDraftProtection, {
    session: { submitTaskIntent: () => undefined },
    profileId: task1.profile_id,
    canWrite: true,
    profiler,
    onClearParked: () => {},
  });
  hook.current.setDirtyDraft(dirtyDraft);
  let proceeded = 0;
  hook.current.guardNavigation(
    { kind: "task", targetId: "task-2", label: "Other" },
    new Event("click"),
    () => {
      proceeded += 1;
    },
  );
  await hook.current.saveAndContinue(new Event("click"));
  expect(proceeded).toBe(0);
  expect(hook.current.prompt?.error).toContain("scope changed");
  expect(started.at(-1)?.ended).toEqual(["failed"]);
  hook.unmount();
});

it("handles draftDiscard without cancelDraft and draftCancel while preserving draft", () => {
  const { profiler, started } = createTestProfiler();
  const cleared: Task["id"][] = [];
  const hook = runHook(useDraftProtection, {
    session: { submitTaskIntent: () => undefined },
    profileId: task1.profile_id,
    canWrite: true,
    profiler,
    onClearParked: (id: Task["id"]) => cleared.push(id),
  });

  hook.current.setDirtyDraft(dirtyDraft);
  let proceeded = 0;
  hook.current.guardNavigation(
    { kind: "task", targetId: "task-2", label: "Other" },
    new Event("click"),
    () => {
      proceeded += 1;
    },
  );
  hook.current.keepEditing(new Event("click"));
  expect(proceeded).toBe(0);
  expect(cleared).toEqual([]);
  expect(hook.current.prompt).toBeUndefined();

  // Re-open on same draft -> discardAndLeave proceeds & clears parked without cancelDraft.
  hook.current.guardNavigation(
    { kind: "task", targetId: "task-2", label: "Other" },
    new Event("click"),
    () => {
      proceeded += 1;
    },
  );
  hook.current.discardAndLeave(new Event("click"));
  expect(proceeded).toBe(1);
  expect(cleared).toEqual([task1.id]);
  expect(hook.current.prompt).toBeUndefined();
  expect(started.map((s) => s.category)).toEqual([
    draftProtectionInteraction.navigate,
    draftProtectionInteraction.cancel,
    draftProtectionInteraction.navigate,
    draftProtectionInteraction.discard,
  ]);
  expect(started.some((s) => s.category.subtype === "cancelDraft")).toBe(false);
  hook.unmount();
});

it("fences late write completion on unmount or profileId switch so stale navigation cannot fire", async () => {
  for (const mode of ["unmount", "profileSwitch"] as const) {
    const { profiler, started } = createTestProfiler();
    const cleared: Task["id"][] = [];
    let resolveWrite!: (outcome: {
      readonly kind: "settled";
      readonly operation_position: {
        readonly generation: "initial";
        readonly seq: 1;
      };
    }) => void;
    const hook = runHook<
      Parameters<typeof useDraftProtection>[0],
      ReturnType<typeof useDraftProtection>
    >(useDraftProtection, {
      session: {
        submitTaskIntent: () => ({
          id: 1,
          result: new Promise((resolve) => {
            resolveWrite = resolve;
          }),
        }),
      },
      profileId: task1.profile_id,
      canWrite: true,
      profiler,
      onClearParked: (id: Task["id"]) => cleared.push(id),
    });
    hook.current.setDirtyDraft(dirtyDraft);
    let proceeded = 0;
    hook.current.guardNavigation(
      { kind: "task", targetId: "task-2", label: "Other" },
      new Event("click"),
      () => {
        proceeded += 1;
      },
    );
    const pending = hook.current.saveAndContinue(new Event("click"));
    if (mode === "unmount") {
      hook.unmount();
    } else {
      hook.rerender({
        session: { submitTaskIntent: () => undefined },
        profileId: "profile-2" as Task["profile_id"],
        canWrite: true,
        profiler,
        onClearParked: (id: Task["id"]) => cleared.push(id),
      });
    }
    resolveWrite({
      kind: "settled",
      operation_position: { generation: "initial", seq: 1 },
    });
    await pending;

    expect(proceeded).toBe(0);
    expect(cleared).toEqual([]);
    expect(started.at(-1)?.ended).toEqual(["superseded"]);
  }
});

it("disables Save and continue offline or with a parked recurrence draft while keeping Discard/Keep editing enabled", async () => {
  const parkedRule = {
    draft: {
      rule: ruleDraft({
        dtstart: { kind: "date", date: "2026-12-01" },
        rrule: "FREQ=DAILY",
        exdate: [],
      } as never),
      start: { kind: "date", date: "2026-12-01" } as NonNullable<
        Task["due_at"]
      >,
    },
    openedOn: undefined,
    base: task1,
  };
  const ruleOnlyDraft: EditorDraft = {
    base: task1,
    values: draftValues(task1),
    rule: parkedRule,
  };
  const bothDraft: EditorDraft = {
    ...dirtyDraft,
    rule: parkedRule,
  };

  expect(needsDraftProtection(ruleOnlyDraft)).toBe(true);
  expect(needsDraftProtection(undefined)).toBe(false);
  expect(
    draftProtectionSaveState({
      draft: dirtyDraft,
      canWrite: false,
      saving: false,
    }),
  ).toMatchObject({ canSave: false });
  expect(
    draftProtectionSaveState({
      draft: ruleOnlyDraft,
      canWrite: true,
      saving: false,
    }),
  ).toMatchObject({ canSave: false });
  expect(
    draftProtectionSaveState({
      draft: bothDraft,
      canWrite: true,
      saving: false,
    }),
  ).toMatchObject({ canSave: false });

  const renderDialog = (draft: EditorDraft, canWrite: boolean) =>
    renderToStaticMarkup(
      <DraftProtectionDialog
        prompt={{
          draft,
          target: {
            kind: "profile",
            targetId: "work-2",
            label: "Personal",
            proceed: () => {},
          },
          saving: false,
        }}
        canWrite={canWrite}
        onSave={() => {}}
        onDiscard={() => {}}
        onCancel={() => {}}
      />,
    );

  const offlineHtml = renderDialog(dirtyDraft, false);
  expect(offlineHtml).toContain("Offline: reconnect");
  expect(offlineHtml).toMatch(
    /data-testid="draft-protection-save"[^>]*disabled=""/,
  );
  expect(offlineHtml).not.toMatch(
    /data-testid="draft-protection-discard"[^>]*disabled=""/,
  );

  const ruleHtml = renderDialog(bothDraft, true);
  expect(ruleHtml).toContain("parked recurrence draft");
  expect(ruleHtml).toMatch(
    /data-testid="draft-protection-save"[^>]*disabled=""/,
  );

  // saveAndContinue also refuses to submit when draft.rule is present.
  let submitted = 0;
  const hook = runHook(useDraftProtection, {
    session: {
      submitTaskIntent: () => {
        submitted += 1;
        return undefined;
      },
    },
    profileId: task1.profile_id,
    canWrite: true,
    onClearParked: () => {},
  });
  hook.current.setDirtyDraft(bothDraft);
  hook.current.guardNavigation(
    { kind: "task", targetId: "task-2", label: "Other" },
    new Event("click"),
    () => {},
  );
  await hook.current.saveAndContinue(new Event("click"));
  expect(submitted).toBe(0);
  hook.unmount();
});
