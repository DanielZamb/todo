import { bindsSelector } from "./oracle-operation.ts";
import type { ScenarioStep } from "./scenario.ts";

export const m63Scenario = "http-m63-transfer";

type Kind = "request" | "probe" | "m63-fixture" | "m63-files" | "m63-purge";
export type M63Plan = {
  readonly id: string;
  readonly kind: Kind;
  readonly method?: string;
  readonly segments?: readonly (string | null)[];
  readonly bearer?: string;
  readonly mode?: "preview" | "apply";
};

const plan = (
  id: string,
  kind: Kind,
  method?: string,
  segments?: readonly (string | null)[],
  bearer?: string,
  mode?: "preview" | "apply",
): M63Plan => ({
  id,
  kind,
  ...(method !== undefined && { method }),
  ...(segments !== undefined && { segments }),
  ...(bearer !== undefined && { bearer }),
  ...(mode !== undefined && { mode }),
});

/** Every step of the M6-3 Scenario, in order: what it sends and as whom. */
export const m63Plans: readonly M63Plan[] = [
  plan("fixture", "m63-fixture", undefined, undefined, undefined, undefined),
  plan(
    "create-anchor",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
    undefined,
  ),
  plan(
    "create-transfer",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
    undefined,
  ),
  plan(
    "create-related",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
    undefined,
  ),
  plan(
    "attach-reference",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "attachments"],
    "owner",
    undefined,
  ),
  plan(
    "upload-image",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "attachments", "upload"],
    "owner",
    undefined,
  ),
  plan(
    "depend-on-anchor",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "dependencies"],
    "owner",
    undefined,
  ),
  plan(
    "depend-inbound",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "dependencies"],
    "owner",
    undefined,
  ),
  plan(
    "show-source",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null],
    "owner",
    undefined,
  ),
  plan(
    "move-source-scoped",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "move"],
    "writer",
    undefined,
  ),
  plan(
    "copy-destination-scoped",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "copy"],
    "other",
    undefined,
  ),
  plan(
    "copy-same-profile",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "copy"],
    "owner",
    undefined,
  ),
  plan(
    "move-absent-destination",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "move"],
    "owner",
    undefined,
  ),
  plan(
    "move-absent-source",
    "request",
    "POST",
    ["profiles", "missing-profile", "tasks", null, "move"],
    "owner",
    undefined,
  ),
  plan(
    "copy-missing-task",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", "m63-absent-task", "copy"],
    "owner",
    undefined,
  ),
  plan(
    "move-wrong-version",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "move"],
    "owner",
    undefined,
  ),
  plan(
    "copy-source",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "copy"],
    "owner",
    undefined,
  ),
  plan(
    "history-copy",
    "request",
    "GET",
    ["profiles", "m63-b", "tasks", null, "history"],
    "owner",
    undefined,
  ),
  plan(
    "create-collision",
    "request",
    "POST",
    ["profiles", "m63-b", "tasks"],
    "owner",
    undefined,
  ),
  plan(
    "move-collision",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "move"],
    "owner",
    undefined,
  ),
  plan(
    "create-mover",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
    undefined,
  ),
  plan(
    "move-mover",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "move"],
    "owner",
    undefined,
  ),
  plan(
    "history-source-after-move",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "owner",
    undefined,
  ),
  plan(
    "history-destination-after-move",
    "request",
    "GET",
    ["profiles", "m63-b", "tasks", null, "history"],
    "owner",
    undefined,
  ),
  plan(
    "revert-move-denied",
    "request",
    "POST",
    ["profiles", "m63-b", "tasks", null, "revert"],
    "other",
    undefined,
  ),
  plan(
    "revert-move",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "revert"],
    "owner",
    undefined,
  ),
  plan(
    "history-source-after-revert",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "owner",
    undefined,
  ),
  plan(
    "history-destination-after-revert",
    "request",
    "GET",
    ["profiles", "m63-b", "tasks", null, "history"],
    "owner",
    undefined,
  ),
  plan(
    "delete-source",
    "request",
    "DELETE",
    ["profiles", "m63-a", "tasks", null],
    "owner",
    undefined,
  ),
  plan(
    "history-deleted",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "reader",
    undefined,
  ),
  plan(
    "show-deleted",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null],
    "reader",
    undefined,
  ),
  plan(
    "history-deleted-foreign",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "other",
    undefined,
  ),
  plan(
    "copy-deleted-stale",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "copy"],
    "owner",
    undefined,
  ),
  plan(
    "copy-deleted-current",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "copy"],
    "owner",
    undefined,
  ),
  plan(
    "move-deleted-current",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "move"],
    "owner",
    undefined,
  ),
  plan(
    "history-after-refusals",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "reader",
    undefined,
  ),
  plan(
    "revert-delete-stale",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "revert"],
    "owner",
    undefined,
  ),
  plan(
    "revert-delete",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "revert"],
    "owner",
    undefined,
  ),
  plan(
    "history-after-restore",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "reader",
    undefined,
  ),
  plan(
    "delete-again",
    "request",
    "DELETE",
    ["profiles", "m63-a", "tasks", null],
    "owner",
    undefined,
  ),
  plan(
    "history-before-preview",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "reader",
    undefined,
  ),
  plan(
    "purge-preview-owner",
    "m63-purge",
    undefined,
    undefined,
    "owner",
    "preview",
  ),
  plan(
    "purge-preview-writer",
    "m63-purge",
    undefined,
    undefined,
    "writer",
    "preview",
  ),
  plan(
    "purge-preview-unscoped",
    "m63-purge",
    undefined,
    undefined,
    "unscoped",
    "preview",
  ),
  plan(
    "history-after-preview",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "reader",
    undefined,
  ),
  plan(
    "files-before-purge",
    "m63-files",
    undefined,
    undefined,
    undefined,
    undefined,
  ),
  plan("purge-apply", "m63-purge", undefined, undefined, "writer", "apply"),
  plan(
    "files-after-purge",
    "m63-files",
    undefined,
    undefined,
    undefined,
    undefined,
  ),
  plan(
    "history-purged",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "reader",
    undefined,
  ),
  plan(
    "history-retained",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "reader",
    undefined,
  ),
  plan(
    "show-copy-after-purge",
    "request",
    "GET",
    ["profiles", "m63-b", "tasks", null],
    "owner",
    undefined,
  ),
  plan(
    "revert-redaction",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "revert"],
    "owner",
    undefined,
  ),
  plan(
    "reopen-purged",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "transition"],
    "owner",
    undefined,
  ),
  plan(
    "purge-route-probe",
    "probe",
    "POST",
    ["profiles", "m63-a", "tasks", "m63-absent-task", "purge"],
    "owner",
    undefined,
  ),
];

const byId = new Map(m63Plans.map((entry) => [entry.id, entry]));
export const m63Plan = (id: string) => byId.get(id);

const same = (
  left: readonly (string | null)[] | undefined,
  right: readonly (string | null)[] | undefined,
) =>
  left?.length === right?.length &&
  (left ?? []).every((segment, index) => segment === right?.[index]);

/**
 * True only for a step that is exactly one planned request or driver step:
 * the same kind, method, path segments and caller alias, with none of those
 * fixed fields supplied by a binding. A rule applies to nothing else.
 */
export function matchesM63Step(step: ScenarioStep) {
  const planned = byId.get(step.id);
  const { input } = step;
  if (
    !planned ||
    step.surface !== "http" ||
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input)
  )
    return false;
  const fields = input as { readonly [key: string]: unknown };
  if (
    fields.kind !== planned.kind ||
    fields.method !== planned.method ||
    fields.bearer !== planned.bearer ||
    fields.mode !== planned.mode
  )
    return false;
  const fixed = (planned.segments ?? []).flatMap((segment, index) =>
    segment === null ? [] : [`/segments/${index}`],
  );
  return (
    same(
      fields.segments as readonly (string | null)[] | undefined,
      planned.segments,
    ) && !bindsSelector(step, "/kind", "/method", "/bearer", "/mode", ...fixed)
  );
}
