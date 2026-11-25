import type {
  MonthRibbon,
  NextOccurrence,
  Rhythm,
  WeekColumn,
} from "@todo/client-core";
import { memo } from "react";

const dayRows = [
  ["MO", "M"],
  ["TU", "T"],
  ["WE", "W"],
  ["TH", "T"],
  ["FR", "F"],
  ["SA", "S"],
  ["SU", "S"],
] as const;

// Weeks as columns, days as rows: how dense the rhythm is (candidate 16,
// recurrence-rhythm.tsx:99-143). The grid is a picture; the sentence, the two
// counts and the dates carry the same facts as text.
function WeekGrid({ columns }: { columns: readonly WeekColumn[] }) {
  return (
    <div
      className="rhythm-grid"
      style={{
        gridTemplateColumns: `16px repeat(${columns.length}, minmax(0, 1fr))`,
      }}
      aria-hidden="true"
    >
      <span />
      {columns.map((column) => (
        <span key={column.days[0]?.date} className="rhythm-month">
          {column.month}
        </span>
      ))}
      {dayRows.map(([id, label], day) => (
        <div
          key={id}
          className="rhythm-row"
          data-weekend={day > 4 || undefined}
        >
          <span className="rhythm-day">{label}</span>
          {columns.map((column) => {
            const cell = column.days[day];
            return (
              <i
                key={cell?.date}
                data-hit={cell?.hit || undefined}
                data-start={cell?.start || undefined}
                data-today={cell?.today || undefined}
                data-before={cell?.before || undefined}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}

// One ribbon per month: where in the month it lands, or that it skips
// (recurrence-rhythm.tsx:145-187).
function MonthRibbons({ ribbons }: { ribbons: readonly MonthRibbon[] }) {
  return (
    <ol className="month-ribbons" aria-hidden="true">
      {ribbons.map((ribbon, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: twelve months from the start
        <li key={index} data-skipped={ribbon.skipped || undefined}>
          <span className="ribbon-month">{ribbon.month}</span>
          <span
            className="ribbon"
            style={{ gridTemplateColumns: "repeat(31, minmax(0, 1fr))" }}
          >
            {ribbon.cells.map((cell) => (
              <i
                key={cell.day}
                data-missing={cell.missing || undefined}
                data-hit={cell.hit || undefined}
                data-weekend={cell.weekend || undefined}
                data-before={cell.before || undefined}
              />
            ))}
          </span>
          <span className="ribbon-day">{ribbon.label}</span>
        </li>
      ))}
    </ol>
  );
}

function NextFive({ next }: { next: readonly NextOccurrence[] }) {
  return (
    <ol className="rhythm-next" aria-label="Next Occurrences">
      {next.map((occurrence, index) => (
        <li key={occurrence.date} data-first={index === 0 || undefined}>
          <span>{occurrence.label}</span>
          {occurrence.gap && <small>{occurrence.gap}</small>}
        </li>
      ))}
      {next.length === 0 && (
        <li className="quiet">No Occurrences in this window.</li>
      )}
    </ol>
  );
}

// What a rule means over time, drawn from its real Occurrences (DESIGN.md:116-122).
export const RhythmPanel = memo(function RhythmPanel({
  rhythm,
}: {
  rhythm: Rhythm;
}) {
  if (rhythm.kind === "empty")
    return (
      <section className="rhythm" aria-label="Rhythm" data-empty="">
        <span className="section-label">Rhythm</span>
        <p className="rhythm-meaning">{rhythm.meaning}</p>
      </section>
    );
  return (
    <section className="rhythm" aria-label="Rhythm">
      <header className="rhythm-head">
        <span className="section-label">Rhythm</span>
        <p className="rhythm-meaning">{rhythm.meaning}</p>
        <dl className="rhythm-stats">
          <div>
            <dt>{rhythm.totalLabel}</dt>
            <dd>{rhythm.total}</dd>
          </div>
          <div data-tone={rhythm.warn ? "warn" : undefined}>
            <dt>{rhythm.secondaryLabel}</dt>
            <dd>{rhythm.secondary}</dd>
          </div>
        </dl>
      </header>
      {rhythm.kind === "weeks" ? (
        <WeekGrid columns={rhythm.columns} />
      ) : (
        <MonthRibbons ribbons={rhythm.ribbons} />
      )}
      <NextFive next={rhythm.next} />
    </section>
  );
});
