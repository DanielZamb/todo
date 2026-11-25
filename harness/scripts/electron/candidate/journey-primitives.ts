import type { ScenarioStep } from "../../../src/index.ts";
import type { Focus } from "./focus-check.ts";

export type Side = "candidate" | "rewrite";

export const passphrase = "scratch verification passphrase";
export const boundaries: Readonly<Record<Side, string>> = {
  candidate: "candidate 15 verification host: in-memory credential, host main",
  rewrite:
    "rewrite Electron harness test mode: stock main, preload and renderer under §5; scratch HOME/userData; in-memory credential and clipboard",
};

export const fixtureTitle = "Inspect the scratch fixture";
export const searchSiblingTitle = "Keep ordinary rows visible";
export const fenceAlphaTitle = "Alpha fence fixture";
export const fenceBetaTitle = "Beta ordinary fixture";
export const blockedBlockerTitle = "Finish prerequisite blocker";
export const blockedDependentTitle = "Ship blocked release";
export const cancelledTitle = "Reopen cancelled fixture";

// A fixed date: a Series starts from the Task's scheduled date, so the comparison never depends on today.
export const seriesStart = "2026-12-07";
export const seriesPickDay = "2026-12-14";
export const weeklyRule = "FREQ=WEEKLY;BYDAY=MO,WE,FR";

export const seriesMonthlyDateTitle = "Parity monthly date";
export const seriesMonthlyPositionTitle = "Parity monthly position";
export const seriesStartDateTitle = "Parity start date";
export const seriesInitialDependencyTitle = "Parity initial dependency";

export const conflictTitle = "Prepare launch notes";
export const conflictMine = "Prepare launch notes for the pilot group";
export const conflictTheirs = "Prepare release notes";

export const seriesConflictTitle = "Review the release metrics";
export const seriesConflictMine = "FREQ=WEEKLY;BYDAY=MO,TU,WE,FR";
export const seriesConflictTheirs = "FREQ=WEEKLY;BYDAY=MO,WE,FR,SU";

export const dependentTitle = "Prepare launch notes";
export const blockerTitle = "Write the release checklist";
export const otherTitle = "Publish the launch post";

export const step = (
  id: string,
  kind: "read" | "click" | "fill" | "absent",
  role: string,
  name: string,
  text?: string,
): ScenarioStep =>
  ({
    id,
    surface: "electron",
    input: { kind, role, name, ...(text === undefined ? {} : { text }) },
    expect: [{ path: "/kind", value: kind }],
  }) as unknown as ScenarioStep;

export const selectStep = (
  id: string,
  role: string,
  name: string,
  value: string,
): ScenarioStep =>
  ({
    id,
    surface: "electron",
    input: { kind: "select", role, name, value },
    expect: [{ path: "/kind", value: "select" }],
  }) as unknown as ScenarioStep;

export const pressStep = (
  id: string,
  key: string,
  role?: string,
  name?: string,
): ScenarioStep =>
  ({
    id,
    surface: "electron",
    input: {
      kind: "press",
      key,
      ...(role !== undefined && { role }),
      ...(name !== undefined && { name }),
    },
    expect: [{ path: "/kind", value: "press" }],
  }) as unknown as ScenarioStep;

export const committed = (id: string, text: string): ScenarioStep =>
  ({
    id,
    surface: "electron",
    input: { kind: "editor-version", text },
    expect: [
      { path: "/text", value: text },
      { path: "/enabled", value: true },
    ],
  }) as unknown as ScenarioStep;

export const rowName = (
  side: Side,
  title: string,
  rows: Readonly<Record<string, string>>,
) => (side === "rewrite" ? `Open ${title}` : (rows[title] ?? title));

export type GroupExpectation = {
  readonly name?: string;
  readonly title: string;
  readonly closed: boolean;
  readonly blocked?: boolean;
};

export type Segment =
  | { readonly steps: readonly ScenarioStep[] }
  | { readonly cli: readonly string[] }
  | { readonly focus: Focus }
  | { readonly key: "Escape" }
  | { readonly checkbox: string }
  | {
      readonly searchFence: {
        readonly staleQuery: string;
        readonly nextQuery: string;
        readonly settleMs?: number;
      };
    }
  | { readonly groupCheck: readonly GroupExpectation[] }
  | { readonly alertCheck: { readonly contains: string } };

export type Seed = {
  readonly role: string;
  readonly argv: readonly string[];
};
