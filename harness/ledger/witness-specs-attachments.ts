import { matchesM63Step } from "../src/oracle-m63-steps.ts";
import type { WitnessSpec } from "./witness-specs.ts";

const empty = { kind: "value", value: [] } as const;
const missing = { kind: "missing" } as const;
const task = "/output/value/task/attachments";
const latest = "/output/value/details/latest/attachments";

/**
 * The steps of M6-3 where candidate 15 and the rewrite print an empty
 * attachments list differently, each at its path and in its direction. Candidate
 * 15 follows how the Task was stored; the rewrite follows the command.
 */
export const measuredAttachments = [
  ["edit-http-made", task, missing, empty],
  ["revert-v2c", task, empty, missing],
  ["move-stale-cli", latest, empty, missing],
  ["copy-stale-cli", latest, empty, missing],
  ["revert-stale-cli", latest, empty, missing],
  ["force-cli-live", latest, empty, missing],
] as const;

export const attachmentsKey: WitnessSpec = {
  appliesTo: (step) =>
    measuredAttachments.some(([id]) => id === step.id) && matchesM63Step(step),
  locations: measuredAttachments.map(([id, path, candidate, rewrite]) => ({
    path,
    appliesTo: (step) => step.id === id,
    candidate,
    rewrite,
  })),
};
