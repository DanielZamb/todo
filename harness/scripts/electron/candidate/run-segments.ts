import { setTimeout as delay } from "node:timers/promises";
import {
  decodeScenario,
  type Scenario,
  type ScenarioStep,
} from "../../../src/index.ts";
import {
  activeElementExpression,
  type Focus,
  focusMismatch,
} from "./focus-check.ts";
import {
  checkboxStep,
  type GroupExpectation,
  type Segment,
} from "./journeys.ts";
import type {
  AdaptedElectronWindow,
  TaskGroupSnapshot,
} from "./window-adapter.ts";

export type SegmentRunnerContext = {
  readonly journey: string;
  readonly side: string;
  readonly boundary: string;
  readonly signal: AbortSignal;
  readonly page: AdaptedElectronWindow;
  readonly report: (event: object) => void;
  readonly capture: (name: string) => Promise<void>;
  readonly checked: (scenario: Scenario) => Promise<boolean>;
  readonly external: (argv: readonly string[]) => Promise<void>;
};

export function matchTaskGroups(
  actualGroups: readonly TaskGroupSnapshot[],
  expectedGroups: readonly GroupExpectation[],
): { readonly matched: boolean; readonly reason?: string } {
  const hasGroupNames = actualGroups.some((group) => group.name.length > 0);
  for (const expected of expectedGroups) {
    let foundGroup: TaskGroupSnapshot | undefined;
    let foundRow: TaskGroupSnapshot["rows"][number] | undefined;
    for (const group of actualGroups) {
      const row = group.rows.find(
        (candidate) => candidate.title === expected.title,
      );
      if (row) {
        foundGroup = group;
        foundRow = row;
        break;
      }
    }
    if (!foundRow || !foundGroup)
      return { matched: false, reason: `Missing row "${expected.title}"` };
    if (foundRow.closed !== expected.closed)
      return {
        matched: false,
        reason: `Row "${expected.title}" closed=${foundRow.closed}, expected ${expected.closed}`,
      };
    if (expected.blocked !== undefined && foundRow.blocked !== expected.blocked)
      return {
        matched: false,
        reason: `Row "${expected.title}" blocked=${foundRow.blocked}, expected ${expected.blocked}`,
      };
    if (
      expected.name !== undefined &&
      hasGroupNames &&
      foundGroup.name !== expected.name
    )
      return {
        matched: false,
        reason: `Row "${expected.title}" in group "${foundGroup.name}", expected "${expected.name}"`,
      };
  }
  return { matched: true };
}

async function waitForCheckbox(
  ctx: SegmentRunnerContext,
  title: string,
  part: number,
): Promise<boolean> {
  const until = Date.now() + 4000;
  let names: string[] = [];
  do {
    names = (await ctx.page.elements(ctx.signal))
      .filter(
        (element) =>
          element.role === "checkbox" && element.name.startsWith(title),
      )
      .map((element) => element.name);
    if (names.length !== 1) await delay(100, undefined, { signal: ctx.signal });
  } while (names.length !== 1 && Date.now() < until);
  ctx.report({ kind: "checkbox", title, names });
  if (names.length !== 1) return false;
  const scenario = decodeScenario({
    id: `p1-${ctx.journey}-${ctx.side}-${part}`,
    boundary: ctx.boundary,
    normalize: [],
    steps: [checkboxStep(`check-${part}`, names[0] ?? title)],
  });
  return ctx.checked(scenario);
}

async function waitForFocus(
  ctx: SegmentRunnerContext,
  expected: Focus,
): Promise<boolean> {
  const until = Date.now() + 2000;
  let actual: Focus | undefined;
  let why: string | undefined;
  do {
    const read = (await ctx.page.command(
      "Runtime.evaluate",
      { expression: activeElementExpression, returnByValue: true },
      ctx.signal,
    )) as { result?: { value?: Focus } };
    actual = read.result?.value;
    why = focusMismatch(actual, expected);
    if (why) await delay(50, undefined, { signal: ctx.signal });
  } while (why && Date.now() < until);
  ctx.report({ kind: "focus", expected, actual, held: !why });
  if (why) {
    await ctx.capture(`p1-${ctx.journey}-${ctx.side}-focus-failed`);
    return false;
  }
  return true;
}

async function runSearchFence(
  ctx: SegmentRunnerContext,
  fence: {
    readonly staleQuery: string;
    readonly nextQuery: string;
    readonly settleMs?: number;
  },
): Promise<boolean> {
  const matches = (await ctx.page.elements(ctx.signal)).filter(
    (element) => element.role === "textbox" && element.name === "Search tasks",
  );
  const input = matches[0];
  if (matches.length !== 1 || input?.node === undefined) {
    ctx.report({
      kind: "search-fence",
      matched: false,
      reason: `Expected unique Search tasks textbox, found ${matches.length}`,
    });
    return false;
  }
  await ctx.page.fill(input.node, fence.staleQuery, ctx.signal);
  await ctx.page.fill(input.node, fence.nextQuery, ctx.signal);
  const settleMs = fence.settleMs ?? 250;
  await delay(settleMs, undefined, { signal: ctx.signal });
  ctx.report({
    kind: "search-fence",
    matched: true,
    staleQuery: fence.staleQuery,
    nextQuery: fence.nextQuery,
    settleMs,
  });
  return true;
}

async function waitForGroupCheck(
  ctx: SegmentRunnerContext,
  expectedGroups: readonly GroupExpectation[],
): Promise<boolean> {
  const until = Date.now() + 4000;
  let actual: TaskGroupSnapshot[] = [];
  let verdict: { readonly matched: boolean; readonly reason?: string } = {
    matched: false,
  };
  do {
    actual = await ctx.page.readTaskGroups(ctx.signal);
    verdict = matchTaskGroups(actual, expectedGroups);
    if (!verdict.matched) await delay(75, undefined, { signal: ctx.signal });
  } while (!verdict.matched && Date.now() < until);
  ctx.report({
    kind: "group-check",
    expected: expectedGroups,
    actual,
    matched: verdict.matched,
    ...(verdict.reason !== undefined && { reason: verdict.reason }),
  });
  if (!verdict.matched) {
    await ctx.capture(`p1-${ctx.journey}-${ctx.side}-group-failed`);
    return false;
  }
  return true;
}

async function waitForAlert(
  ctx: SegmentRunnerContext,
  contains: string,
): Promise<boolean> {
  const until = Date.now() + 4000;
  let matchedText: string | undefined;
  do {
    const elements = await ctx.page.elements(ctx.signal);
    const match = elements.find(
      (element) =>
        (element.role === "alert" || element.role === "StaticText") &&
        element.name.includes(contains),
    );
    matchedText = match?.name;
    if (!matchedText) await delay(75, undefined, { signal: ctx.signal });
  } while (!matchedText && Date.now() < until);
  ctx.report({
    kind: "alert-check",
    contains,
    matched: matchedText !== undefined,
    ...(matchedText !== undefined && { text: matchedText }),
  });
  if (!matchedText) {
    await ctx.capture(`p1-${ctx.journey}-${ctx.side}-alert-failed`);
    return false;
  }
  return true;
}

async function runStepSegment(
  ctx: SegmentRunnerContext,
  steps: readonly ScenarioStep[],
  part: number,
): Promise<boolean> {
  const scenario = decodeScenario({
    id: `p1-${ctx.journey}-${ctx.side}-${part}`,
    boundary: ctx.boundary,
    normalize: [],
    steps,
  });
  return ctx.checked(scenario);
}

/** Runs a multi-segment Electron parity journey sequentially, halting on the first failed check. */
export async function runSegments(
  segments: readonly Segment[],
  ctx: SegmentRunnerContext,
): Promise<boolean> {
  let part = 0;
  for (const segment of segments) {
    if ("cli" in segment) {
      await ctx.external(segment.cli);
      continue;
    }
    if ("checkbox" in segment) {
      part += 1;
      if (!(await waitForCheckbox(ctx, segment.checkbox, part))) return false;
      continue;
    }
    if ("key" in segment) {
      await ctx.page.press(segment.key, undefined, ctx.signal);
      ctx.report({ kind: "key", key: segment.key });
      continue;
    }
    if ("focus" in segment) {
      if (!(await waitForFocus(ctx, segment.focus))) return false;
      continue;
    }
    if ("searchFence" in segment) {
      if (!(await runSearchFence(ctx, segment.searchFence))) return false;
      continue;
    }
    if ("groupCheck" in segment) {
      if (!(await waitForGroupCheck(ctx, segment.groupCheck))) return false;
      continue;
    }
    if ("alertCheck" in segment) {
      if (!(await waitForAlert(ctx, segment.alertCheck.contains))) return false;
      continue;
    }
    part += 1;
    if (!(await runStepSegment(ctx, segment.steps, part))) return false;
  }
  return true;
}
