import { CliFailure } from "./output.ts";

const deferred = {
  quickAdd: { capability: "Quick add parsing", unit: "M5-3" },
  recurrence: { capability: "Recurrence", unit: "M5-4" },
  purge: { capability: "Purge", unit: "M6-3" },
};

export function unavailable(key: keyof typeof deferred) {
  const { capability, unit } = deferred[key];
  return new CliFailure(
    2,
    "not_yet_available",
    `${capability} is not available in this build (${unit})`,
  );
}
