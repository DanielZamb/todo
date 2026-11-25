import type { DiagnosticsSnapshot } from "@todo/profiler";
import { Button } from "@ui-sdk/react/button";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { omittedSummary } from "./diagnostics-format.ts";
import { Icon } from "./icons.tsx";

export type PaneProps = {
  readonly snapshot: DiagnosticsSnapshot;
  readonly selectedRow: string | null;
  readonly onSelectRow: (rowId: string, event: Event) => void;
  readonly copyText?: (value: string) => Promise<void>;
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

export type StatGridObjectItem = {
  readonly label: string;
  readonly value: string;
  readonly tone?: "danger" | "primary";
  readonly truncate?: boolean;
  readonly copyable?: boolean;
};

export type StatGridItem =
  | readonly [string, string, ("danger" | "primary")?]
  | StatGridObjectItem;

function normalizeStatItem(raw: StatGridItem): StatGridObjectItem {
  if (Array.isArray(raw)) {
    const [label, value, tone] = raw as readonly [
      string,
      string,
      ("danger" | "primary")?,
    ];
    return { label, value, tone };
  }
  return raw as StatGridObjectItem;
}

function CopyableStatValue({
  label,
  value,
  copyText,
}: {
  readonly label: string;
  readonly value: string;
  readonly copyText?: (text: string) => Promise<void>;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      if (timerRef.current !== undefined) clearTimeout(timerRef.current);
    },
    [],
  );

  function handleCopy() {
    const performCopy =
      copyText ??
      (async (text: string) => {
        if (
          typeof navigator !== "undefined" &&
          navigator.clipboard?.writeText
        ) {
          await navigator.clipboard.writeText(text);
        }
      });
    void performCopy(value).then(
      () => {
        setCopied(true);
        if (timerRef.current !== undefined) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setCopied(false), 1800);
      },
      () => {},
    );
  }

  return (
    <div className="diagnostics-stat-copyable">
      <span className="diagnostics-stat-truncate" title={value}>
        {value}
      </span>
      <Button
        type="button"
        className="diagnostics-copy-btn"
        aria-label={copied ? `Copied ${label}` : `Copy ${label}`}
        title={copied ? "Copied" : `Copy ${label}`}
        data-copied={copied ? "" : undefined}
        onClick={handleCopy}
      >
        <Icon name={copied ? "check" : "copy"} />
      </Button>
    </div>
  );
}

export function StatGrid({
  items,
  copyText,
}: {
  items: readonly StatGridItem[];
  copyText?: (value: string) => Promise<void>;
}) {
  return (
    <dl className="diagnostics-stat-grid">
      {items.map((raw) => {
        const item = normalizeStatItem(raw);
        return (
          <div key={item.label} data-tone={item.tone}>
            <dt>{item.label}</dt>
            <dd>
              {item.copyable ? (
                <CopyableStatValue
                  label={item.label}
                  value={item.value}
                  copyText={copyText}
                />
              ) : item.truncate ? (
                <span className="diagnostics-stat-truncate" title={item.value}>
                  {item.value}
                </span>
              ) : (
                item.value
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function DiagnosticsCard({ children }: { children: ReactNode }) {
  return <section className="diagnostics-card">{children}</section>;
}
