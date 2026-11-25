import type { DiagnosticsSnapshot } from "@todo/profiler";
import { useId } from "react";
import {
  buildLatencyChartModel,
  buildThroughputChartModel,
  CHART_VIEWBOX,
} from "./diagnostics-charts-model.ts";
import { formatDurationMs, formatRate } from "./diagnostics-format.ts";
import "./diagnostics-charts.css";

function formatLatencyAxis(value: number) {
  if (value === 0) return "0";
  return value >= 100 ? `${Math.round(value)} ms` : `${value.toFixed(1)} ms`;
}

function formatRateAxis(value: number) {
  if (value === 0) return "0/s";
  return value >= 10 ? `${Math.round(value)}/s` : `${value.toFixed(1)}/s`;
}

export function LatencyChartCard({
  samples,
  windowSeconds,
}: {
  readonly samples: readonly number[];
  readonly windowSeconds: number;
}) {
  const gradientId = useId();
  const model = buildLatencyChartModel(samples, windowSeconds);
  const plotRight = CHART_VIEWBOX.width - CHART_VIEWBOX.right;
  const baselineY = CHART_VIEWBOX.height - CHART_VIEWBOX.bottom;

  return (
    <section
      className="diagnostics-chart-card"
      aria-label="Rolling latency telemetry"
    >
      <header className="diagnostics-chart-head">
        <div>
          <h3>Request latency trend</h3>
          <p className="diagnostics-chart-sub">
            {windowSeconds}s rolling window ·{" "}
            {model.count === 1 ? "1 sample" : `${model.count} samples`}
          </p>
        </div>
        <div className="diagnostics-chart-legend" aria-hidden="true">
          <span className="diagnostics-legend-item" data-series="latency">
            Samples
          </span>
          <span className="diagnostics-legend-item" data-series="rolling">
            Rolling mean
          </span>
          <span className="diagnostics-legend-item" data-series="mean">
            Mean
          </span>
        </div>
      </header>

      <dl className="diagnostics-chart-stats">
        <div>
          <dt>Min</dt>
          <dd>{formatDurationMs(model.min)}</dd>
        </div>
        <div>
          <dt>Mean</dt>
          <dd>{formatDurationMs(model.mean)}</dd>
        </div>
        <div>
          <dt>p99</dt>
          <dd>{formatDurationMs(model.p99)}</dd>
        </div>
        <div
          data-tone={
            model.max !== null && model.max >= 20 ? "danger" : undefined
          }
        >
          <dt>Max</dt>
          <dd>{formatDurationMs(model.max)}</dd>
        </div>
      </dl>

      {!model.hasData ? (
        <div
          className="diagnostics-chart-empty"
          role="img"
          aria-label={model.ariaLabel}
        >
          No request latency samples recorded yet.
        </div>
      ) : (
        <svg
          className="diagnostics-chart-svg"
          viewBox={`0 0 ${CHART_VIEWBOX.width} ${CHART_VIEWBOX.height}`}
          role="img"
          aria-label={model.ariaLabel}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="0%"
                className="diagnostics-chart-area-top"
                data-series="latency"
              />
              <stop
                offset="100%"
                className="diagnostics-chart-area-bottom"
                data-series="latency"
              />
            </linearGradient>
          </defs>
          {model.yTicks.map((tick) => (
            <g key={tick.value}>
              <line
                x1={CHART_VIEWBOX.left}
                y1={tick.y}
                x2={plotRight}
                y2={tick.y}
                className="diagnostics-chart-grid"
              />
              <text
                x={CHART_VIEWBOX.left - 8}
                y={tick.y}
                textAnchor="end"
                dominantBaseline="middle"
                className="diagnostics-chart-axis"
              >
                {formatLatencyAxis(tick.value)}
              </text>
            </g>
          ))}
          {model.meanY !== null && (
            <line
              x1={CHART_VIEWBOX.left}
              y1={model.meanY}
              x2={plotRight}
              y2={model.meanY}
              strokeDasharray="3 3"
              className="diagnostics-chart-ref"
              data-series="mean"
            />
          )}
          <path d={model.areaPath} fill={`url(#${gradientId})`} />
          <path
            d={model.samplePath}
            fill="none"
            className="diagnostics-chart-line"
            data-series="latency"
          />
          <path
            d={model.rollingMeanPath}
            fill="none"
            strokeDasharray="5 3"
            className="diagnostics-chart-line"
            data-series="rolling"
          />
          {model.peakPoint && (
            <circle
              cx={model.peakPoint.x}
              cy={model.peakPoint.y}
              r={3.5}
              className="diagnostics-chart-dot"
              data-series="peak"
            />
          )}
          {model.latestPoint && (
            <circle
              cx={model.latestPoint.x}
              cy={model.latestPoint.y}
              r={4}
              className="diagnostics-chart-dot"
              data-series="latency"
            />
          )}
          <text
            x={CHART_VIEWBOX.left}
            y={baselineY + 16}
            textAnchor="start"
            className="diagnostics-chart-axis"
          >
            -{windowSeconds}s
          </text>
          <text
            x={plotRight}
            y={baselineY + 16}
            textAnchor="end"
            className="diagnostics-chart-axis"
          >
            Now
          </text>
        </svg>
      )}
    </section>
  );
}

export function ThroughputChartCard({
  samples,
  currentRate,
  windowSeconds,
}: {
  readonly samples: readonly number[];
  readonly currentRate: number;
  readonly windowSeconds: number;
}) {
  const gradientId = useId();
  const model = buildThroughputChartModel(samples, currentRate, windowSeconds);
  const plotRight = CHART_VIEWBOX.width - CHART_VIEWBOX.right;
  const baselineY = CHART_VIEWBOX.height - CHART_VIEWBOX.bottom;

  return (
    <section
      className="diagnostics-chart-card"
      aria-label="System operation load telemetry"
    >
      <header className="diagnostics-chart-head">
        <div>
          <h3>Operation load</h3>
          <p className="diagnostics-chart-sub">
            {windowSeconds}s throughput window ·{" "}
            {model.count === 1 ? "1 sample" : `${model.count} samples`}
          </p>
        </div>
        <div className="diagnostics-chart-legend" aria-hidden="true">
          <span className="diagnostics-legend-item" data-series="throughput">
            Load
          </span>
          <span className="diagnostics-legend-item" data-series="mean">
            Mean
          </span>
          <span className="diagnostics-legend-item" data-series="peak">
            Peak
          </span>
        </div>
      </header>

      <dl className="diagnostics-chart-stats">
        <div>
          <dt>Current</dt>
          <dd>{formatRate(model.current)}</dd>
        </div>
        <div>
          <dt>Mean</dt>
          <dd>{model.mean === null ? "—" : formatRate(model.mean)}</dd>
        </div>
        <div>
          <dt>Peak</dt>
          <dd>{model.peak === null ? "—" : formatRate(model.peak)}</dd>
        </div>
      </dl>

      {!model.hasData ? (
        <div
          className="diagnostics-chart-empty"
          role="img"
          aria-label={model.ariaLabel}
        >
          No operation throughput samples recorded yet.
        </div>
      ) : (
        <svg
          className="diagnostics-chart-svg"
          viewBox={`0 0 ${CHART_VIEWBOX.width} ${CHART_VIEWBOX.height}`}
          role="img"
          aria-label={model.ariaLabel}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="0%"
                className="diagnostics-chart-area-top"
                data-series="throughput"
              />
              <stop
                offset="100%"
                className="diagnostics-chart-area-bottom"
                data-series="throughput"
              />
            </linearGradient>
          </defs>
          {model.yTicks.map((tick) => (
            <g key={tick.value}>
              <line
                x1={CHART_VIEWBOX.left}
                y1={tick.y}
                x2={plotRight}
                y2={tick.y}
                className="diagnostics-chart-grid"
              />
              <text
                x={CHART_VIEWBOX.left - 8}
                y={tick.y}
                textAnchor="end"
                dominantBaseline="middle"
                className="diagnostics-chart-axis"
              >
                {formatRateAxis(tick.value)}
              </text>
            </g>
          ))}
          {model.peakY !== null && (
            <line
              x1={CHART_VIEWBOX.left}
              y1={model.peakY}
              x2={plotRight}
              y2={model.peakY}
              strokeDasharray="2 3"
              className="diagnostics-chart-ref"
              data-series="peak"
            />
          )}
          {model.meanY !== null && (
            <line
              x1={CHART_VIEWBOX.left}
              y1={model.meanY}
              x2={plotRight}
              y2={model.meanY}
              strokeDasharray="4 3"
              className="diagnostics-chart-ref"
              data-series="mean"
            />
          )}
          <path d={model.areaPath} fill={`url(#${gradientId})`} />
          <path
            d={model.linePath}
            fill="none"
            className="diagnostics-chart-line"
            data-series="throughput"
          />
          {model.peakPoint && (
            <circle
              cx={model.peakPoint.x}
              cy={model.peakPoint.y}
              r={3.5}
              className="diagnostics-chart-dot"
              data-series="peak"
            />
          )}
          {model.latestPoint && (
            <circle
              cx={model.latestPoint.x}
              cy={model.latestPoint.y}
              r={4}
              className="diagnostics-chart-dot"
              data-series="throughput"
            />
          )}
          <text
            x={CHART_VIEWBOX.left}
            y={baselineY + 16}
            textAnchor="start"
            className="diagnostics-chart-axis"
          >
            -{windowSeconds}s
          </text>
          <text
            x={plotRight}
            y={baselineY + 16}
            textAnchor="end"
            className="diagnostics-chart-axis"
          >
            Now
          </text>
        </svg>
      )}
    </section>
  );
}

export function DiagnosticsLiveChartsGrid({
  snapshot,
}: {
  readonly snapshot: DiagnosticsSnapshot;
}) {
  return (
    <div className="diagnostics-charts-grid">
      <LatencyChartCard
        samples={snapshot.latency.samples}
        windowSeconds={snapshot.latency.window_seconds}
      />
      <ThroughputChartCard
        samples={snapshot.operations.samples}
        currentRate={snapshot.operations.per_second}
        windowSeconds={snapshot.operations.window_seconds}
      />
    </div>
  );
}
