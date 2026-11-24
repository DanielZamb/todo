import type { DiagnosticsSnapshot } from "@todo/profiler";
import type { ReactNode } from "react";
import { omittedSummary } from "./diagnostics-format.ts";
import { Icon } from "./icons.tsx";

export type PaneProps = {
  readonly snapshot: DiagnosticsSnapshot;
  readonly selectedRow: string | null;
  readonly onSelectRow: (rowId: string, event: Event) => void;
};

type OmittedMap = Readonly<Record<string, number>>;

export function OmittedBadge({
  omitted,
  listKey,
}: {
  omitted: OmittedMap;
  listKey: string;
}) {
  const info = omittedSummary(omitted, listKey);
  if (!info) return null;
  return (
    <span
      className="diagnostics-omitted"
      data-important={info.important > 0 ? "" : undefined}
    >
      {info.count} omitted
      {info.important > 0 ? ` (${info.important} important)` : ""}
    </span>
  );
}

export function SectionHeading({
  title,
  count,
  omitted,
  listKey,
}: {
  title: string;
  count?: number;
  omitted?: OmittedMap;
  listKey?: string;
}) {
  return (
    <div className="diagnostics-section-head">
      <h3>
        {title}
        {count !== undefined && (
          <span className="diagnostics-count">{count}</span>
        )}
      </h3>
      {omitted && listKey && (
        <OmittedBadge omitted={omitted} listKey={listKey} />
      )}
    </div>
  );
}

export function SelectableRow({
  id,
  selectedRow,
  onSelectRow,
  primary,
  secondary,
  badge,
  tone,
  details,
}: {
  id: string;
  selectedRow: string | null;
  onSelectRow: (rowId: string, event: Event) => void;
  primary: string;
  secondary?: string;
  badge?: string;
  tone?: "primary" | "danger";
  details: readonly (readonly [string, string])[];
}) {
  const expanded = selectedRow === id;
  return (
    <li className="diagnostics-row-item">
      <button
        type="button"
        className="diagnostics-row"
        aria-expanded={expanded}
        data-selected={expanded ? "" : undefined}
        onClick={(event) => onSelectRow(id, event.nativeEvent)}
      >
        <span className="diagnostics-row-chevron">
          <Icon name={expanded ? "chevronDown" : "chevronRight"} />
        </span>
        <span className="diagnostics-row-main">
          <span className="diagnostics-row-title">{primary}</span>
          {secondary && (
            <span className="diagnostics-row-sub">{secondary}</span>
          )}
        </span>
        {badge && (
          <span className="diagnostics-pill" data-tone={tone}>
            {badge}
          </span>
        )}
      </button>
      {expanded && (
        <dl className="diagnostics-row-detail">
          {details.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
}

export function StatGrid({
  items,
}: {
  items: readonly (readonly [string, string, ("danger" | "primary")?])[];
}) {
  return (
    <dl className="diagnostics-stat-grid">
      {items.map(([label, value, tone]) => (
        <div key={label} data-tone={tone}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function DiagnosticsCard({ children }: { children: ReactNode }) {
  return <section className="diagnostics-card">{children}</section>;
}
