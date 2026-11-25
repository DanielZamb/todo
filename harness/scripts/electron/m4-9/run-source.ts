import assert from "node:assert/strict";
import { isAbsolute, join } from "node:path";

export const WATCH_SOURCE = "b52d9ebeac816c140493f749e1725411884a662b";
export const PRODUCT_DIFF_PATHS = [
  "apps",
  "packages",
  "pnpm-lock.yaml",
  ":(exclude)apps/electron/test/keychain-attribution-cases.ts",
] as const;

export type GitRunner = (args: readonly string[]) => string;

export interface ParsedRunArgs {
  readonly mode: string;
  readonly workspace: string;
  readonly runtime: string;
  readonly evidence: string;
  readonly maybeFixture: string | undefined;
  readonly batchesArg: string;
  readonly repetitionsArg: string;
  readonly source: string | undefined;
  readonly dist: string | undefined;
  readonly bin: string | undefined;
}

export interface ResolvedRunSource {
  readonly source: string;
  readonly sourceTree: string;
  readonly externalArtifacts: boolean;
  readonly dist: string;
  readonly bin: string;
}

/** Validate a full lowercase 40-character git SHA-1 object id. */
export function assertCommitSha(value: string, label = "source"): string {
  const trimmed = value.trim();
  assert.match(trimmed, /^[0-9a-f]{40}$/u, `Invalid ${label} commit SHA`);
  return trimmed;
}

/** Parse positional M4-9 runner arguments plus optional `--source`, `--dist`, and `--bin` flags. */
export function parseRunArgs(argv: readonly string[]): ParsedRunArgs {
  const positionals: string[] = [];
  let source: string | undefined;
  let dist: string | undefined;
  let bin: string | undefined;

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === undefined) continue;
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const equals = arg.indexOf("=");
    const flag = equals >= 0 ? arg.slice(0, equals) : arg;
    let value: string | undefined;
    if (equals >= 0) {
      value = arg.slice(equals + 1);
    } else {
      assert.ok(index + 1 < argv.length, `Missing value for ${flag}`);
      value = argv[++index];
    }
    assert.ok(value && !value.startsWith("--"), `Missing value for ${flag}`);
    switch (flag) {
      case "--source":
        assert.equal(source, undefined, "Duplicate --source flag");
        source = value;
        break;
      case "--dist":
        assert.equal(dist, undefined, "Duplicate --dist flag");
        dist = value;
        break;
      case "--bin":
        assert.equal(bin, undefined, "Duplicate --bin flag");
        bin = value;
        break;
      default:
        assert.fail(`Unknown option ${flag}`);
    }
  }

  const [
    mode = "",
    workspace = "",
    runtime = "",
    evidence = "",
    maybeFixture,
    batchesArg = "",
    repetitionsArg = "",
  ] = positionals;
  assert.ok(
    workspace &&
      runtime &&
      evidence &&
      [workspace, runtime, evidence].every(isAbsolute),
    "Usage: run.ts <mode> <workspace> <runtime> <evidence> [fixture batches repetitions] [--source <sha>] [--dist <dir> --bin <dir>]",
  );
  assert.equal(
    dist !== undefined,
    bin !== undefined,
    "Pass both --dist and --bin together for external artifacts",
  );
  if (dist !== undefined && bin !== undefined) {
    assert.ok(
      isAbsolute(dist) && isAbsolute(bin),
      "--dist and --bin must be absolute paths",
    );
  }

  return {
    mode,
    workspace,
    runtime,
    evidence,
    maybeFixture,
    batchesArg,
    repetitionsArg,
    source,
    dist,
    bin,
  };
}

/** Resolve source/tree commits and verify in-place workspace cleanliness or external paired artifacts. */
export function resolveRunSource(options: {
  readonly workspace: string;
  readonly git: GitRunner;
  readonly source?: string | undefined;
  readonly dist?: string | undefined;
  readonly bin?: string | undefined;
}): ResolvedRunSource {
  const { workspace, git } = options;
  assert.ok(workspace && isAbsolute(workspace), "workspace must be absolute");
  assert.equal(
    options.dist !== undefined,
    options.bin !== undefined,
    "Pass both --dist and --bin together for external artifacts",
  );
  const externalArtifacts =
    options.dist !== undefined && options.bin !== undefined;
  const dist = options.dist ?? join(workspace, "apps/electron/dist");
  const bin = options.bin ?? join(workspace, ".scratch/bin");
  assert.ok(
    isAbsolute(dist) && isAbsolute(bin),
    "--dist and --bin must be absolute paths",
  );

  const source = assertCommitSha(
    options.source ?? git(["rev-parse", "HEAD"]),
    "source",
  );
  const resolvedCommit = assertCommitSha(
    git(["rev-parse", "--verify", `${source}^{commit}`]),
    "resolved commit",
  );
  assert.equal(resolvedCommit, source);
  const sourceTree = assertCommitSha(
    git(["rev-parse", "--verify", `${source}^{tree}`]),
    "sourceTree",
  );

  if (!externalArtifacts) {
    assert.equal(
      git(["diff", source, "--", ...PRODUCT_DIFF_PATHS]),
      "",
      `Workspace product files differ from ${source}`,
    );
  }

  return {
    source,
    sourceTree,
    externalArtifacts,
    dist,
    bin,
  };
}
