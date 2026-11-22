import { join } from "node:path";

/** Paths and handles every stage of the packaged phase shares. */
export type Context = {
  /** The clone being gated. */
  readonly root: string;
  /** The gate's temp root: scratch HOME, TMPDIR and the rendered profile live here. */
  readonly work: string;
  /** `<root>/.scratch/bin`: where the package build scripts write. */
  readonly bin: string;
  /** `<root>/.scratch/packaged`: engine dylibs, evidence, reports, logs, fixtures. */
  readonly packaged: string;
  readonly logs: string;
  readonly reports: string;
  readonly evidence: string;
  readonly home: string;
  readonly tmp: string;
};

export function contextFor(root: string, work: string): Context {
  const packaged = join(root, ".scratch/packaged");
  return {
    root,
    work,
    bin: join(root, ".scratch/bin"),
    packaged,
    logs: join(packaged, "logs"),
    reports: join(packaged, "reports"),
    evidence: join(packaged, "evidence"),
    home: join(work, "home"),
    tmp: join(work, "tmp"),
  };
}

/** Exit codes of the packaged phase. The gate passes them through. */
export const Exit = {
  ok: 0,
  setup: 2,
  diskStop: 3,
  diskHold: 4,
  manifest: 10,
  isolation: 11,
  build: 12,
  tests: 13,
  census: 14,
} as const;
