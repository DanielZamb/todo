import { Meter, MeterIndicator, MeterTrack } from "@ui-sdk/react/meter";
import {
  formatPerTaskEnergy,
  type LoadScaleMax,
  type PriorityMix,
  type ProfileLoad,
} from "./profiles-projects-state.ts";

function PriorityMixBar({ priorities }: { readonly priorities: PriorityMix }) {
  const total = priorities.p1 + priorities.p2 + priorities.p3 + priorities.p4;
  const pct = (value: number) => (total > 0 ? (value / total) * 100 : 0);
  const stops = [
    ["P1", priorities.p1],
    ["P2", priorities.p2],
    ["P3", priorities.p3],
    ["P4", priorities.p4],
  ] as const;
  return (
    <div
      className="profiles-priority-bar"
      title={`Priority mix: P1 ${priorities.p1}, P2 ${priorities.p2}, P3 ${priorities.p3}, P4 ${priorities.p4}`}
    >
      {stops.map(([label, count]) =>
        count > 0 ? (
          <span
            key={label}
            className="profiles-priority-stop"
            data-priority={label}
            style={{ width: `${pct(count)}%` }}
          />
        ) : null,
      )}
    </div>
  );
}

function MetricMeterRow({
  label,
  valueText,
  value,
  max,
}: {
  readonly label: string;
  readonly valueText: string;
  readonly value: number;
  readonly max: number;
}) {
  return (
    <div className="profiles-metric">
      <div className="profiles-metric-row">
        <span className="profiles-metric-name">{label}</span>
        <span className="profiles-metric-num">{valueText}</span>
      </div>
      <Meter
        className="profiles-meter"
        value={value}
        max={Math.max(1, max)}
        aria-label={label}
      >
        <MeterTrack>
          <MeterIndicator />
        </MeterTrack>
      </Meter>
    </div>
  );
}

export function LoadMetricsColumns({
  totals,
  scale,
}: {
  readonly totals: Pick<
    ProfileLoad["summary"],
    | "open"
    | "energy"
    | "unweighted"
    | "perTaskEnergy"
    | "priorities"
    | "links"
    | "blocked"
    | "overdue"
  >;
  readonly scale: LoadScaleMax;
}) {
  const unweightedSuffix =
    totals.unweighted > 0 ? ` (+${totals.unweighted} unrated)` : "";
  return (
    <>
      <div className="profiles-metrics-grid">
        <MetricMeterRow
          label="Open"
          valueText={`${totals.open}`}
          value={totals.open}
          max={scale.open}
        />
        <MetricMeterRow
          label="Energy"
          valueText={`${totals.energy} (${formatPerTaskEnergy(totals.perTaskEnergy)}/task${unweightedSuffix})`}
          value={totals.energy}
          max={scale.energy}
        />
        <div className="profiles-metric">
          <div className="profiles-metric-row">
            <span className="profiles-metric-name">Priority P1</span>
            <span className="profiles-metric-num">{totals.priorities.p1}</span>
          </div>
          <PriorityMixBar priorities={totals.priorities} />
        </div>
      </div>
      <div className="profiles-chips">
        <span className="profiles-chip">{totals.links} links</span>
        <span
          className="profiles-chip"
          data-tone={totals.blocked > 0 ? "danger" : undefined}
        >
          {totals.blocked} blocked
        </span>
        <span
          className="profiles-chip"
          data-tone={totals.overdue > 0 ? "important" : undefined}
        >
          {totals.overdue} overdue
        </span>
      </div>
    </>
  );
}
