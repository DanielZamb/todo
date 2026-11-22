import { HiddenValue } from "../shell/hidden-value.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { ConflictField, ConflictRule } from "./conflict-guard.ts";
import "./conflict-fields.css";

// What a review shows, as plain text: the rule when there is one, then one row for each
// field the draft would write, the draft's value above the latest accepted one. It is
// read only; the description stays behind its reveal switch. A word-level highlight of
// the difference belongs to the Conflict resolution view (P1 6886134b), not here.
export function ConflictRows({
  label,
  version,
  fields,
  rule,
  earlier = false,
  profiler,
}: {
  label: string;
  version: number;
  fields: readonly ConflictField[];
  rule?: ConflictRule | undefined;
  // The draft is the person's earlier one, kept after Start from Version N.
  earlier?: boolean;
  profiler?: ShellProfiler | undefined;
}) {
  const yours = earlier ? "Your earlier" : "Yours";
  return (
    <dl className="conflict-rows" aria-label={label}>
      {rule && (
        <>
          <dt>{earlier ? "Your earlier rule" : "Your rule"}</dt>
          <dd className="conflict-rule">
            {rule.yours.name}
            <code>{rule.yours.rrule}</code>
          </dd>
          <dt>Latest accepted · Version {version}</dt>
          <dd className="conflict-rule">
            {rule.latest.name}
            <code>{rule.latest.rrule}</code>
          </dd>
        </>
      )}
      {fields.map((field) => (
        <div className="conflict-field" data-field={field.key} key={field.key}>
          <dt>{field.label}</dt>
          <dd>
            <span className="conflict-side">{yours}</span>
            {field.hidden ? (
              <HiddenValue
                label={`${yours} ${field.label.toLowerCase()}`}
                value={field.yours}
                showLabel={false}
                profiler={profiler}
              />
            ) : (
              field.yours
            )}
          </dd>
          <dd>
            <span className="conflict-side">Version {version}</span>
            {field.hidden ? (
              <HiddenValue
                label={`Version ${version} ${field.label.toLowerCase()}`}
                value={field.latest}
                showLabel={false}
                profiler={profiler}
              />
            ) : (
              field.latest
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
