import { CliFailure } from "./output.ts";

// The server previews neither Move nor Copy yet, and a client must not decide the rules. Each
// refusal names what is missing; the unit that adds the preview removes its entry (M7-1 needs this
// table empty).
const deferred = {
  moveDryRun: {
    capability: "Move dry run",
    unit: "preview on POST move, a PLATFORM follow-up to M6-3",
  },
  copyDryRun: {
    capability: "Copy dry run",
    unit: "preview on POST copy, a PLATFORM follow-up to M6-3",
  },
};

export function unavailable(key: keyof typeof deferred) {
  const { capability, unit } = deferred[key];
  return new CliFailure(
    2,
    "not_yet_available",
    `${capability} is not available in this build (${unit})`,
  );
}
