import { expect, it } from "@effect/vitest";
import type { IntentOutcome } from "@todo/client-core";
import type { ReactElement } from "react";
import { beforeEach, vi } from "vitest";
import type { KeptDrafts } from "../session/kept-drafts.ts";
import { hookedReact, type MountedProps, mountTree } from "./hook-harness.ts";
import { fixtureTask } from "./task-fixture.ts";

vi.mock("react", async (importOriginal) =>
  hookedReact(await importOriginal<typeof import("react")>()),
);

const { AddTask } = await import("./add-task.tsx");
const { LostAddNotice, SlowAnswerNotice } = await import(
  "./quick-add-recovery.tsx"
);
const { QuickAddLine } = await import("./quick-add-line.tsx");

type Sent = {
  readonly title: string;
  readonly signal: AbortSignal | undefined;
  readonly answer: (outcome: IntentOutcome) => Promise<void>;
};

const unknown = {
  kind: "unknown",
  code: "write_outcome_unknown",
  reason: "Check History before trying again.",
} as unknown as IntentOutcome;
const settled = { kind: "settled" } as unknown as IntentOutcome;
const click = { nativeEvent: undefined };

let sent: Sent[];
let kept: KeptDrafts;
let added: number;
beforeEach(() => {
  sent = [];
  added = 0;
  kept = { editors: new Map(), opened: undefined, quickAdd: undefined };
});

function mount({ open = true } = {}) {
  const base = {
    profile: fixtureTask().profile_id,
    profileName: "Work",
    session: {
      submitTaskIntent: (
        _profile: unknown,
        call: { readonly payload?: { readonly title?: string } },
        options: { readonly signal?: AbortSignal },
      ) => {
        let resolve: (outcome: IntentOutcome) => void = () => {};
        const promise = new Promise<IntentOutcome>((done) => {
          resolve = done;
        });
        sent.push({
          title: JSON.stringify(call),
          signal: options.signal,
          answer: async (outcome) => {
            resolve(outcome);
            await promise;
            await Promise.resolve();
          },
        });
        return { id: sent.length, result: promise };
      },
    } as never,
    canWrite: true,
    pending: false,
    dismiss: () => {},
    onAdded: () => {
      added++;
    },
    returnFocus: () => null,
    kept,
  };
  const props = (isOpen: boolean) => ({ ...base, open: isOpen });
  const tree = mountTree(
    AddTask as unknown as (props: Record<string, unknown>) => ReactElement,
    props(open),
    new Set<unknown>([LostAddNotice, SlowAnswerNotice]),
  );
  const labelled = (label: string) =>
    tree.findAll(({ props }) => props.children === label);
  return {
    ...tree,
    setOpen: (isOpen: boolean) => tree.rerender(props(isOpen)),
    line: () => tree.findOne(({ type }) => type === QuickAddLine).props,
    shows: (label: string) => labelled(label).length > 0,
    press(label: string) {
      const [button] = labelled(label);
      if (!button) throw new Error(`There is no "${label}" button`);
      (button as ReactElement<MountedProps>).props.onClick?.(click);
    },
    write(title: string) {
      (this.line().onChange as (value: string) => void)(title);
      (this.line().onSubmitClick as (event: unknown) => void)(undefined);
    },
    close: () =>
      (
        tree.findOne(({ type }) => type === QuickAddLine).props
          .lineAction as ReactElement<{
          children: ReactElement<MountedProps>[];
        }>
      ).props.children[1]?.props.onClick?.(click),
  };
}

it("still asks about a lost line after Quick Add was closed and opened again", async () => {
  const sheet = mount();
  sheet.write("Call the bank");
  await sent[0]?.answer(unknown);
  expect(sheet.shows("Add again")).toBe(true);

  sheet.close();
  sheet.setOpen(false);
  sheet.setOpen(true);

  expect(sheet.shows("It is in the list")).toBe(true);
  expect(sheet.shows("Add again")).toBe(true);
  expect(sheet.line()).toMatchObject({
    value: "Call the bank",
    readOnly: true,
    submitDisabled: true,
  });
  (sheet.line().onSubmitClick as (event: unknown) => void)(undefined);
  expect(sent).toHaveLength(1);
});

it("clears the line without a request when the Task is in the list", async () => {
  const sheet = mount();
  sheet.write("Call the bank");
  await sent[0]?.answer(unknown);
  sheet.press("It is in the list");

  expect(sent).toHaveLength(1);
  expect(added).toBe(1);
  expect(sheet.line()).toMatchObject({ value: "", readOnly: false });
  expect(sheet.shows("Add again")).toBe(false);
  expect(kept.quickAdd).toBeUndefined();
});

it("sends the line a second time only when somebody asks for it", async () => {
  const sheet = mount();
  sheet.write("Call the bank");
  await sent[0]?.answer(unknown);
  sheet.press("Add again");
  expect(sent.map(({ title }) => title)).toEqual([
    sent[0]?.title,
    sent[0]?.title,
  ]);
  expect(sheet.shows("Add again")).toBe(false);

  await sent[1]?.answer(settled);
  expect(added).toBe(1);
  expect(sheet.line().value).toBe("");
  expect(kept.quickAdd).toBeUndefined();
});

it("asks about the lost line in the next workspace", async () => {
  const before = mount();
  before.write("Call the bank");
  before.unmount();
  await sent[0]?.answer(unknown);
  expect(kept.quickAdd).toMatchObject({
    title: "Call the bank",
    state: "unknown",
  });

  const next = mount();
  expect(next.line()).toMatchObject({ value: "Call the bank", readOnly: true });
  expect(next.shows("Add again")).toBe(true);
});

it("starts empty when the answer came after the workspace went away", async () => {
  const before = mount();
  before.write("Call the bank");
  before.unmount();
  await sent[0]?.answer(settled);
  expect(kept.quickAdd?.state).toBe("added");

  const next = mount();
  expect(next.line().value).toBe("");
  expect(next.shows("Add again")).toBe(false);
  expect(kept.quickAdd).toBeUndefined();
});

it("offers to stop waiting after 2 seconds, and then asks whether the Task was added", async () => {
  vi.useFakeTimers();
  try {
    const sheet = mount();
    sheet.write("Call the bank");
    vi.advanceTimersByTime(1900);
    expect(sheet.shows("Stop waiting")).toBe(false);
    vi.advanceTimersByTime(200);
    sheet.press("Stop waiting");

    expect(sent[0]?.signal?.aborted).toBe(true);
    expect(sheet.shows("Add again")).toBe(true);
    expect(kept.quickAdd?.state).toBe("unknown");

    // The server had answered, and only its Patch was missing.
    await sent[0]?.answer(settled);
    expect(added).toBe(1);
    expect(sheet.shows("Add again")).toBe(false);
    expect(sheet.line().value).toBe("");
  } finally {
    vi.useRealTimers();
  }
});

it("ignores the answer to a line that somebody added again", async () => {
  vi.useFakeTimers();
  try {
    const sheet = mount();
    sheet.write("Call the bank");
    vi.advanceTimersByTime(2100);
    sheet.press("Stop waiting");
    sheet.press("Add again");
    await sent[0]?.answer(unknown);
    expect(sheet.shows("Add again")).toBe(false);
    expect(kept.quickAdd?.state).toBe("sent");
    await sent[1]?.answer(settled);
    expect(added).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});
