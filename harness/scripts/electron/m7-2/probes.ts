import { setTimeout as delay } from "node:timers/promises";
import { Schema } from "effect";
import type { ElectronSession } from "../../../src/electron/driver.ts";
import type { ScenarioDriver } from "../../../src/scenario-runner.ts";
import { createM69ScenarioDriver } from "../m6-9/driver.ts";

const ClickPrefixInput = Schema.Struct({
  kind: Schema.Literal("click-prefix"),
  role: Schema.NonEmptyString,
  prefix: Schema.NonEmptyString,
  contains: Schema.optionalKey(Schema.NonEmptyString),
});

const FillControlInput = Schema.Struct({
  kind: Schema.Literal("fill-control"),
  role: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  text: Schema.String,
});

const AssertAppearanceInput = Schema.Struct({
  kind: Schema.Literal("assert-appearance"),
  expected: Schema.Literals(["light", "dark"]),
});

const AssertPlanningEyebrowInput = Schema.Struct({
  kind: Schema.Literal("assert-planning-eyebrow"),
});

const AssertGroupCountsInput = Schema.Struct({
  kind: Schema.Literal("assert-group-counts"),
  minGroups: Schema.Int,
});

const AssertFooterTotalInput = Schema.Struct({
  kind: Schema.Literal("assert-footer-total"),
  minTotal: Schema.Int,
  maxTotal: Schema.optionalKey(Schema.Int),
});

const AssertCustomSeriesInput = Schema.Struct({
  kind: Schema.Literal("assert-custom-series"),
  expectedRule: Schema.NonEmptyString,
});

const CaptureCheckInput = Schema.Struct({
  kind: Schema.Literal("capture-check"),
  checkId: Schema.NonEmptyString,
});

const decodeClickPrefix = Schema.decodeUnknownSync(ClickPrefixInput, {
  onExcessProperty: "error",
});
const decodeFillControl = Schema.decodeUnknownSync(FillControlInput, {
  onExcessProperty: "error",
});
const decodeAppearance = Schema.decodeUnknownSync(AssertAppearanceInput, {
  onExcessProperty: "error",
});
const decodeEyebrow = Schema.decodeUnknownSync(AssertPlanningEyebrowInput, {
  onExcessProperty: "error",
});
const decodeGroupCounts = Schema.decodeUnknownSync(AssertGroupCountsInput, {
  onExcessProperty: "error",
});
const decodeFooterTotal = Schema.decodeUnknownSync(AssertFooterTotalInput, {
  onExcessProperty: "error",
});
const decodeCustomSeries = Schema.decodeUnknownSync(AssertCustomSeriesInput, {
  onExcessProperty: "error",
});
const decodeCaptureCheck = Schema.decodeUnknownSync(CaptureCheckInput, {
  onExcessProperty: "error",
});

export const appearanceProbeExpression = `document.documentElement.dataset.appearance ?? ""`;

export const planningEyebrowProbeExpression = `(() => {
  const el = document.querySelector(".shell-eyebrow");
  return el?.textContent?.trim() ?? null;
})()`;

export const groupCountsProbeExpression = `(() => {
  return Array.from(document.querySelectorAll("section.task-group"), (section) => {
    const name = section.querySelector(".task-group-toggle, h2")?.textContent?.trim() ?? "";
    const countText = section.querySelector(".task-group-heading span")?.textContent?.trim() ?? "";
    const rowCount = section.querySelectorAll("li.task-row").length;
    return { name, countText, rowCount };
  });
})()`;

export const footerTotalProbeExpression = `(() => {
  const text = document.querySelector("footer.task-list-total")?.textContent?.trim() ?? null;
  const rowCount = document.querySelectorAll("li.task-row").length;
  return { text, rowCount };
})()`;

export const customSeriesProbeExpression = `(() => {
  const dialog = document.querySelector(".series-dialog");
  if (!dialog) return { open: false };
  const ruleLabel = dialog.querySelector(".rule-preview .quiet")?.textContent?.trim() ?? "";
  const ruleCode = dialog.querySelector(".rule-preview code")?.textContent?.trim() ?? "";
  const ruleNotes = Array.from(dialog.querySelectorAll(".rule-preview p.quiet"), (p) =>
    p.textContent?.trim() ?? ""
  ).join(" ");
  const radios = Array.from(dialog.querySelectorAll('.preset-cards [role="radio"]'));
  const allPresetsDisabled =
    radios.length > 0 &&
    radios.every(
      (el) =>
        el.hasAttribute("disabled") ||
        el.getAttribute("aria-disabled") === "true" ||
        el.hasAttribute("data-disabled"),
    );
  const startTrigger = dialog.querySelector('button[aria-label="Series start"]');
  const startDisabled = Boolean(
    startTrigger &&
      (startTrigger.hasAttribute("disabled") ||
        startTrigger.getAttribute("aria-disabled") === "true"),
  );
  const buttons = Array.from(dialog.querySelectorAll(".series-footer button"));
  const findBtn = (label) =>
    buttons.find((b) => b.textContent?.trim() === label);
  const saveBtn = findBtn("Save Series");
  const skipBtn = findBtn("Skip Occurrence");
  const isDisabled = (el) =>
    Boolean(
      !el ||
        el.hasAttribute("disabled") ||
        el.getAttribute("aria-disabled") === "true",
    );
  return {
    open: true,
    ruleLabel,
    ruleCode,
    ruleNotes,
    allPresetsDisabled,
    startDisabled,
    saveDisabled: isDisabled(saveBtn),
    skipEnabled: !isDisabled(skipBtn),
  };
})()`;

export type M72DriverHooks = {
  readonly waitMs?: number | undefined;
  readonly evaluateDom: (
    expression: string,
    signal: AbortSignal,
  ) => Promise<unknown>;
  readonly onCaptureCheck?:
    | ((checkId: string) => Promise<void> | void)
    | undefined;
};

const COUNT_LABEL = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;
const EYEBROW_DATE = /^[A-Z][a-z]+,\s+[A-Z][a-z]+\s+\d{1,2}$/u;

/** Scenario driver extending M6-9 role/name navigation with M7-2 DOM & AX probes. */
export function createM72ScenarioDriver(
  hooks: M72DriverHooks,
): ScenarioDriver<ElectronSession> {
  const waitMs = hooks.waitMs ?? 6_000;
  const baseDriver = createM69ScenarioDriver({
    waitMs,
    checkDesktopShell: async () => {
      throw new Error("Unexpected desktop shell check in M7-2 suite");
    },
  });

  async function pollUntil<A>(
    check: () => Promise<
      | { readonly done: true; readonly value: A }
      | { readonly done: false; readonly reason: string }
    >,
    signal: AbortSignal,
  ): Promise<A> {
    const deadline = performance.now() + waitMs;
    let lastReason = "Timed out";
    while (true) {
      signal.throwIfAborted();
      const attempt = await check();
      if (attempt.done) return attempt.value;
      lastReason = attempt.reason;
      if (performance.now() >= deadline) throw new Error(lastReason);
      await delay(25, undefined, { signal });
    }
  }

  return async (context) => {
    const raw = context.input;
    const kind =
      raw && typeof raw === "object" && "kind" in raw
        ? (raw as { readonly kind: unknown }).kind
        : undefined;
    const { window } = context.session;
    const signal = context.signal;

    if (kind === "click-prefix") {
      const { role, prefix, contains } = decodeClickPrefix(raw);
      return pollUntil(async () => {
        const matches = (await window.elements(signal)).filter(
          (e) =>
            e.role === role &&
            e.name.startsWith(prefix) &&
            (contains === undefined || e.name.includes(contains)),
        );
        if (matches.length > 1) {
          throw new Error(
            `Ambiguous click-prefix ${role} "${prefix}" (${matches.length} matches)`,
          );
        }
        const match = matches[0];
        if (match?.node === undefined) {
          return {
            done: false,
            reason: `Missing click-prefix role "${role}" starting with "${prefix}"`,
          };
        }
        await window.click(match.node, signal);
        return { done: true, value: { kind: "click-prefix", role, prefix } };
      }, signal);
    }

    if (kind === "fill-control") {
      const { role, name, text } = decodeFillControl(raw);
      return pollUntil(async () => {
        const matches = (await window.elements(signal)).filter(
          (e) => e.role === role && e.name === name,
        );
        if (matches.length > 1) {
          throw new Error(`Ambiguous fill-control ${role} "${name}"`);
        }
        const match = matches[0];
        if (match?.node === undefined) {
          return {
            done: false,
            reason: `Missing fill-control role "${role}" and name "${name}"`,
          };
        }
        await window.fill(match.node, text, signal);
        return { done: true, value: { kind: "fill-control", role, name } };
      }, signal);
    }

    if (kind === "assert-appearance") {
      const { expected } = decodeAppearance(raw);
      return pollUntil(async () => {
        const actual = await hooks.evaluateDom(
          appearanceProbeExpression,
          signal,
        );
        if (actual === expected) {
          return { done: true, value: { kind: "assert-appearance", expected } };
        }
        return {
          done: false,
          reason: `Expected appearance "${expected}", got "${String(actual)}"`,
        };
      }, signal);
    }

    if (kind === "assert-planning-eyebrow") {
      decodeEyebrow(raw);
      return pollUntil(async () => {
        const text = await hooks.evaluateDom(
          planningEyebrowProbeExpression,
          signal,
        );
        if (typeof text === "string" && EYEBROW_DATE.test(text)) {
          return {
            done: true,
            value: { kind: "assert-planning-eyebrow", text },
          };
        }
        return {
          done: false,
          reason: `Invalid planning header eyebrow date: ${String(text)}`,
        };
      }, signal);
    }

    if (kind === "assert-group-counts") {
      const { minGroups } = decodeGroupCounts(raw);
      return pollUntil(async () => {
        const groups = (await hooks.evaluateDom(
          groupCountsProbeExpression,
          signal,
        )) as ReadonlyArray<{
          name: string;
          countText: string;
          rowCount: number;
        }>;
        if (!Array.isArray(groups) || groups.length < minGroups) {
          return {
            done: false,
            reason: `Expected >= ${minGroups} task groups, got ${Array.isArray(groups) ? groups.length : 0}`,
          };
        }
        const bad = groups.find((g) => g.countText !== COUNT_LABEL(g.rowCount));
        if (bad) {
          return {
            done: false,
            reason: `Group "${bad.name}" count "${bad.countText}" !== "${COUNT_LABEL(bad.rowCount)}"`,
          };
        }
        return {
          done: true,
          value: { kind: "assert-group-counts", groups: groups.length },
        };
      }, signal);
    }

    if (kind === "assert-footer-total") {
      const { minTotal, maxTotal } = decodeFooterTotal(raw);
      return pollUntil(async () => {
        const footer = (await hooks.evaluateDom(
          footerTotalProbeExpression,
          signal,
        )) as { text: string | null; rowCount: number };
        const expected = COUNT_LABEL(footer.rowCount);
        if (
          footer.text === expected &&
          footer.rowCount >= minTotal &&
          (maxTotal === undefined || footer.rowCount <= maxTotal)
        ) {
          return {
            done: true,
            value: { kind: "assert-footer-total", total: footer.rowCount },
          };
        }
        return {
          done: false,
          reason: `Footer "${String(footer.text)}" vs rows=${footer.rowCount} (bounds ${minTotal}..${String(maxTotal)})`,
        };
      }, signal);
    }

    if (kind === "assert-custom-series") {
      const { expectedRule } = decodeCustomSeries(raw);
      return pollUntil(async () => {
        const probe = (await hooks.evaluateDom(
          customSeriesProbeExpression,
          signal,
        )) as {
          open: boolean;
          ruleLabel?: string;
          ruleCode?: string;
          ruleNotes?: string;
          allPresetsDisabled?: boolean;
          startDisabled?: boolean;
          saveDisabled?: boolean;
          skipEnabled?: boolean;
        };
        if (
          probe.open &&
          probe.ruleLabel === "RFC 5545 · Read only" &&
          probe.ruleCode === expectedRule &&
          probe.ruleNotes?.includes("Preset editing is unavailable.") &&
          probe.allPresetsDisabled &&
          probe.startDisabled &&
          probe.saveDisabled &&
          probe.skipEnabled
        ) {
          return {
            done: true,
            value: { kind: "assert-custom-series", expectedRule },
          };
        }
        return {
          done: false,
          reason: `Custom Series controls mismatch: ${JSON.stringify(probe)}`,
        };
      }, signal);
    }

    if (kind === "capture-check") {
      const { checkId } = decodeCaptureCheck(raw);
      await hooks.onCaptureCheck?.(checkId);
      return { kind: "capture-check", checkId };
    }

    return await baseDriver(context);
  };
}
