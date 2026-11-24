// M6-6. A build that must skip the macOS login-password check for a test swaps the whole of apps/cli/src/macos-password.ts for a
// stub at bundle time (apps/cli/scripts/build-reset-probe.ts), as candidate 15's build-routing-probes.ts does. The stub carries
// this marker, so a scan can tell a bypass build from a release build. The marker lives in this module and is imported by the
// probe script and the tests; the rule below keeps its literal text out of every shipped source.
export const bypassMarker = "todoTestOnlyMacPasswordBypass";

export const bypassRule = {
  id: "M6-6",
  text: "the macOS-password bypass marker appears only in the test-only probe build, its tests and the docs, never in shipped source",
} as const;

// Where the marker's literal text may appear: this module, the CLI's probe script and tests, the docs and the harness.
const allowed = [
  /^scripts\/bypass-rule\.ts$/u,
  /^scripts\/check-structure\.ts$/u,
  /^apps\/cli\/scripts\//u,
  /^apps\/cli\/test\//u,
  /^docs\//u,
  /^harness\//u,
];

export function bypassViolations(
  files: ReadonlyArray<{ readonly path: string; readonly text: string }>,
): ReadonlyArray<string> {
  return files
    .filter(
      ({ path, text }) =>
        text.includes(bypassMarker) &&
        !allowed.some((place) => place.test(path)),
    )
    .map(({ path }) => path)
    .sort();
}
