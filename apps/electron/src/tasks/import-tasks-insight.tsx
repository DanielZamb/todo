import { Button } from "@ui-sdk/react/button";
import type { CSSProperties } from "react";
import { Icon } from "../shell/icons.tsx";
import {
  extractImportRowSignals,
  summarizeImportSchema,
} from "./import-tasks-schema.ts";
import {
  IMPORT_PREVIEW_LIMIT,
  type ParsedImportDocument,
  type ParsedImportRow,
} from "./import-tasks-state.ts";

const energyBars = [1, 2, 3, 4, 5] as const;

export function ImportTasksInsight({
  parsed,
  fileName,
  inspectedIndex,
  onInspect,
}: {
  readonly parsed: Extract<ParsedImportDocument, { ok: true }>;
  readonly fileName: string | undefined;
  readonly inspectedIndex: number | undefined;
  readonly onInspect: (index: number, event: Event) => void;
}) {
  const schema = summarizeImportSchema(parsed.rows);
  const validCount = parsed.rows.length - parsed.invalidCount;
  const visibleRows = parsed.rows.slice(0, IMPORT_PREVIEW_LIMIT);
  const inspectedRow =
    inspectedIndex !== undefined ? parsed.rows[inspectedIndex] : undefined;

  return (
    <section className="import-insight" aria-label="File contents">
      <header className="import-insight-head">
        <span className="import-insight-icon" aria-hidden="true">
          <Icon name="fields" />
        </span>
        <div className="import-insight-file">
          <strong>{fileName ?? "Pasted JSON"}</strong>
          <span className="bulk-dialog-subtitle">
            {parsed.rows.length} items · {schema.length} fields
          </span>
        </div>
        <div className="import-insight-health">
          <div
            className="import-health"
            role="img"
            aria-label={`${validCount} of ${parsed.rows.length} look like Tasks`}
          >
            <span data-tone="ok" style={{ flexGrow: validCount || 0.0001 }} />
            <span
              data-tone="bad"
              style={{ flexGrow: parsed.invalidCount || 0.0001 }}
            />
          </div>
          <span className="import-health-label">
            <strong>{validCount}</strong> look like Tasks
            {parsed.invalidCount > 0 && (
              <>
                {" · "}
                <strong data-tone="bad">{parsed.invalidCount}</strong> need
                attention
              </>
            )}
          </span>
        </div>
      </header>

      <div className="import-insight-body">
        {schema.length > 0 && (
          <section className="import-schema" aria-label="Schema">
            <h3 className="bulk-section-title">Schema</h3>
            <table className="import-schema-table">
              <thead>
                <tr>
                  <th>Field</th>
                  <th>Becomes</th>
                  <th>Filled</th>
                  <th>Example</th>
                </tr>
              </thead>
              <tbody>
                {schema.map((field) => (
                  <tr
                    key={field.key}
                    data-known={field.known || undefined}
                    data-unknown={!field.known || undefined}
                  >
                    <td>
                      <code>{field.key}</code>
                      <small>{field.kinds.join(" | ")}</small>
                    </td>
                    <td>
                      {field.targetLabel ? (
                        field.targetLabel
                      ) : (
                        <span className="import-unknown">
                          <Icon name="alert" />
                          Not a Task field
                        </span>
                      )}
                    </td>
                    <td>
                      <span className="import-coverage">
                        <i style={{ width: `${field.percent}%` }} />
                      </span>
                      <small>{field.percent}%</small>
                    </td>
                    <td>
                      <code className="import-sample">{field.sample}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <section className="import-as-tasks" aria-label="Import items">
          <div className="bulk-section-head">
            <h3 className="bulk-section-title">
              Items ({parsed.rows.length} total, {parsed.invalidCount} invalid)
            </h3>
            {parsed.rows.length > IMPORT_PREVIEW_LIMIT && (
              <span className="bulk-dialog-subtitle">
                Showing first {IMPORT_PREVIEW_LIMIT} of {parsed.rows.length}
              </span>
            )}
          </div>

          {visibleRows.length === 0 ? (
            <p className="bulk-dialog-subtitle">No items in payload.</p>
          ) : (
            <ul className="import-task-list">
              {visibleRows.map((row) => (
                <ImportPreviewTaskRow
                  key={`${row.index}:${row.externalId}`}
                  row={row}
                  inspected={inspectedIndex === row.index}
                  onInspect={(event) => onInspect(row.index, event)}
                />
              ))}
            </ul>
          )}

          {inspectedRow && (
            <section
              className="bulk-inspect-detail"
              aria-label="Inspected item"
            >
              <p>
                <strong>External id:</strong> {inspectedRow.externalId}
              </p>
              {inspectedRow.matchedTask && (
                <p>
                  <strong>Matched Task:</strong> {inspectedRow.matchedTask.id}{" "}
                  (v{inspectedRow.matchedTask.version})
                </p>
              )}
              {inspectedRow.errors.length > 0 && (
                <p className="bulk-error">
                  Validation: {inspectedRow.errors.join(" ")}
                </p>
              )}
            </section>
          )}
        </section>
      </div>
    </section>
  );
}

function ImportPreviewTaskRow({
  row,
  inspected,
  onInspect,
}: {
  readonly row: ParsedImportRow;
  readonly inspected: boolean;
  readonly onInspect: (event: Event) => void;
}) {
  const signals = extractImportRowSignals(row);
  const invalid = row.errors.length > 0;
  return (
    <li
      className="import-task-row"
      data-state={invalid ? "rejected" : undefined}
      data-priority={signals.priority}
      data-closed={signals.isClosed || undefined}
      data-energy={signals.energy ?? undefined}
      style={{ "--energy": signals.energy ?? 0 } as CSSProperties}
    >
      <span
        className="import-ring"
        data-priority={signals.priority}
        aria-hidden="true"
      />
      <div className="import-task-body">
        <span className="import-task-title">{row.title}</span>
        <div className="import-task-meta">
          <span className="import-priority" data-priority={signals.priority}>
            {signals.priority}
          </span>
          {signals.energy !== null && (
            <span
              className="import-energy"
              role="img"
              aria-label={`Energy ${signals.energy} of 5`}
            >
              {energyBars.map((bar) => (
                <i
                  key={bar}
                  data-on={bar <= (signals.energy ?? 0) || undefined}
                />
              ))}
            </span>
          )}
          {signals.estimateMin !== null && <span>{signals.estimateMin}m</span>}
          {signals.dueText && (
            <span className="import-date">Due {signals.dueText}</span>
          )}
          {!signals.dueText && signals.scheduledText && (
            <span className="import-date">
              <Icon name="dates" />
              {signals.scheduledText}
            </span>
          )}
          {signals.projectName && (
            <span className="import-project">{signals.projectName}</span>
          )}
          {signals.tags.length > 0 && (
            <span className="import-tags">
              {signals.tags.map((tag) => `#${tag}`).join(" ")}
            </span>
          )}
          {row.matchedTask && (
            <span className="import-version">v{row.effectiveVersion}</span>
          )}
          <code className="import-external">{row.externalId}</code>
          {invalid && (
            <span className="import-invalid">{row.errors.join(" ")}</span>
          )}
        </div>
      </div>
      <Button
        type="button"
        className="import-inspect-btn"
        onClick={(event) => onInspect(event.nativeEvent)}
      >
        {inspected ? "Hide" : "Inspect"}
      </Button>
    </li>
  );
}
