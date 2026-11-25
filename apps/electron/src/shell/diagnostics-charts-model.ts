export const CHART_VIEWBOX = {
  width: 560,
  height: 168,
  top: 14,
  right: 16,
  bottom: 26,
  left: 52,
} as const;

export type ChartPoint = {
  readonly x: number;
  readonly y: number;
  readonly value: number;
  readonly index: number;
};

export type ChartTick = {
  readonly value: number;
  readonly y: number;
};

export type LatencyChartModel = {
  readonly count: number;
  readonly hasData: boolean;
  readonly min: number | null;
  readonly mean: number | null;
  readonly p99: number | null;
  readonly max: number | null;
  readonly latest: number | null;
  readonly yMax: number;
  readonly yTicks: readonly ChartTick[];
  readonly points: readonly ChartPoint[];
  readonly samplePath: string;
  readonly areaPath: string;
  readonly rollingMeanPath: string;
  readonly meanY: number | null;
  readonly peakPoint: ChartPoint | null;
  readonly latestPoint: ChartPoint | null;
  readonly ariaLabel: string;
};

export type ThroughputChartModel = {
  readonly count: number;
  readonly hasData: boolean;
  readonly current: number;
  readonly mean: number | null;
  readonly peak: number | null;
  readonly yMax: number;
  readonly yTicks: readonly ChartTick[];
  readonly points: readonly ChartPoint[];
  readonly linePath: string;
  readonly areaPath: string;
  readonly meanY: number | null;
  readonly peakY: number | null;
  readonly peakPoint: ChartPoint | null;
  readonly latestPoint: ChartPoint | null;
  readonly ariaLabel: string;
};

export function sanitizeSamples(samples: readonly number[]): number[] {
  const out: number[] = [];
  for (const sample of samples) {
    if (typeof sample === "number" && Number.isFinite(sample) && sample >= 0) {
      out.push(sample);
    }
  }
  return out;
}

export function computeQuantile(
  sorted: readonly number[],
  quantile: number,
): number | null {
  if (sorted.length === 0) return null;
  const clamped = Math.min(1, Math.max(0, quantile));
  const rank = Math.max(1, Math.ceil(clamped * sorted.length));
  return sorted[Math.min(sorted.length - 1, rank - 1)] ?? null;
}

export function computeRollingMean(
  samples: readonly number[],
  windowSize = 5,
): number[] {
  if (samples.length === 0) return [];
  const size = Math.max(1, Math.floor(windowSize));
  const out: number[] = [];
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] ?? 0;
    if (i >= size) sum -= samples[i - size] ?? 0;
    const count = Math.min(size, i + 1);
    out.push(sum / count);
  }
  return out;
}

export function niceAxisMax(maxValue: number): number {
  if (!Number.isFinite(maxValue) || maxValue <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(maxValue));
  const normalized = maxValue / magnitude;
  const step =
    normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}

function plotBounds() {
  return {
    plotWidth: CHART_VIEWBOX.width - CHART_VIEWBOX.left - CHART_VIEWBOX.right,
    plotHeight: CHART_VIEWBOX.height - CHART_VIEWBOX.top - CHART_VIEWBOX.bottom,
    baselineY: CHART_VIEWBOX.height - CHART_VIEWBOX.bottom,
  };
}

function toY(value: number, yMax: number, plotHeight: number): number {
  const ratio = yMax > 0 ? Math.min(1, Math.max(0, value / yMax)) : 0;
  return Number((CHART_VIEWBOX.top + plotHeight * (1 - ratio)).toFixed(2));
}

function toPoints(values: readonly number[], yMax: number): ChartPoint[] {
  const { plotWidth, plotHeight } = plotBounds();
  if (values.length === 0) return [];
  if (values.length === 1) {
    const value = values[0] ?? 0;
    return [
      {
        x: Number((CHART_VIEWBOX.left + plotWidth / 2).toFixed(2)),
        y: toY(value, yMax, plotHeight),
        value,
        index: 0,
      },
    ];
  }
  return values.map((value, index) => ({
    x: Number(
      (CHART_VIEWBOX.left + (plotWidth * index) / (values.length - 1)).toFixed(
        2,
      ),
    ),
    y: toY(value, yMax, plotHeight),
    value,
    index,
  }));
}

function lineFromPoints(points: readonly ChartPoint[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) {
    const pt = points[0];
    if (!pt) return "";
    const left = Math.max(CHART_VIEWBOX.left, pt.x - 16);
    const right = Math.min(
      CHART_VIEWBOX.width - CHART_VIEWBOX.right,
      pt.x + 16,
    );
    return `M ${left.toFixed(2)} ${pt.y.toFixed(2)} L ${right.toFixed(2)} ${pt.y.toFixed(2)}`;
  }
  return points
    .map((pt, index) => `${index === 0 ? "M" : "L"} ${pt.x} ${pt.y}`)
    .join(" ");
}

function areaFromPoints(points: readonly ChartPoint[]): string {
  if (points.length === 0) return "";
  const { baselineY } = plotBounds();
  if (points.length === 1) {
    const pt = points[0];
    if (!pt) return "";
    const left = Math.max(CHART_VIEWBOX.left, pt.x - 16);
    const right = Math.min(
      CHART_VIEWBOX.width - CHART_VIEWBOX.right,
      pt.x + 16,
    );
    return `M ${left.toFixed(2)} ${baselineY} L ${left.toFixed(2)} ${pt.y.toFixed(2)} L ${right.toFixed(2)} ${pt.y.toFixed(2)} L ${right.toFixed(2)} ${baselineY} Z`;
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return "";
  return `${lineFromPoints(points)} L ${last.x} ${baselineY} L ${first.x} ${baselineY} Z`;
}

function buildTicks(yMax: number): ChartTick[] {
  const { plotHeight } = plotBounds();
  return [0, yMax / 2, yMax].map((value) => ({
    value,
    y: toY(value, yMax, plotHeight),
  }));
}

function findPeak(points: readonly ChartPoint[]): ChartPoint | null {
  let peak: ChartPoint | null = null;
  for (const pt of points) {
    if (!peak || pt.value >= peak.value) peak = pt;
  }
  return peak;
}

export function buildLatencyChartModel(
  rawSamples: readonly number[],
  windowSeconds: number,
): LatencyChartModel {
  const values = sanitizeSamples(rawSamples);
  if (values.length === 0) {
    return {
      count: 0,
      hasData: false,
      min: null,
      mean: null,
      p99: null,
      max: null,
      latest: null,
      yMax: 1,
      yTicks: buildTicks(1),
      points: [],
      samplePath: "",
      areaPath: "",
      rollingMeanPath: "",
      meanY: null,
      peakPoint: null,
      latestPoint: null,
      ariaLabel: `Request latency chart over ${windowSeconds} seconds: no samples recorded.`,
    };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const min = sorted[0] ?? 0;
  const max = sorted[sorted.length - 1] ?? 0;
  const sum = values.reduce((acc, value) => acc + value, 0);
  const mean = sum / values.length;
  const p99 = computeQuantile(sorted, 0.99);
  const latest = values[values.length - 1] ?? null;
  const rolling = computeRollingMean(values, 5);
  const yMax = niceAxisMax(Math.max(max, mean, 1));
  const { plotHeight } = plotBounds();
  const points = toPoints(values, yMax);
  const rollingPoints = toPoints(rolling, yMax);
  return {
    count: values.length,
    hasData: true,
    min,
    mean,
    p99,
    max,
    latest,
    yMax,
    yTicks: buildTicks(yMax),
    points,
    samplePath: lineFromPoints(points),
    areaPath: areaFromPoints(points),
    rollingMeanPath: lineFromPoints(rollingPoints),
    meanY: toY(mean, yMax, plotHeight),
    peakPoint: findPeak(points),
    latestPoint: points[points.length - 1] ?? null,
    ariaLabel: `Request latency chart over ${windowSeconds} seconds: ${values.length} samples, mean ${mean.toFixed(1)} ms, peak ${max.toFixed(1)} ms.`,
  };
}

export function buildThroughputChartModel(
  rawSamples: readonly number[],
  currentRate: number,
  windowSeconds: number,
): ThroughputChartModel {
  const values = sanitizeSamples(rawSamples);
  const current =
    typeof currentRate === "number" &&
    Number.isFinite(currentRate) &&
    currentRate >= 0
      ? currentRate
      : 0;
  if (values.length === 0) {
    return {
      count: 0,
      hasData: false,
      current,
      mean: null,
      peak: null,
      yMax: 1,
      yTicks: buildTicks(1),
      points: [],
      linePath: "",
      areaPath: "",
      meanY: null,
      peakY: null,
      peakPoint: null,
      latestPoint: null,
      ariaLabel: `Operation throughput chart over ${windowSeconds} seconds: current ${current.toFixed(2)} per second, no historical samples.`,
    };
  }
  const sum = values.reduce((acc, value) => acc + value, 0);
  const mean = sum / values.length;
  const peak = values.reduce((acc, value) => (value > acc ? value : acc), 0);
  const yMax = niceAxisMax(Math.max(peak, current, 1));
  const { plotHeight } = plotBounds();
  const points = toPoints(values, yMax);
  return {
    count: values.length,
    hasData: true,
    current,
    mean,
    peak,
    yMax,
    yTicks: buildTicks(yMax),
    points,
    linePath: lineFromPoints(points),
    areaPath: areaFromPoints(points),
    meanY: toY(mean, yMax, plotHeight),
    peakY: toY(peak, yMax, plotHeight),
    peakPoint: findPeak(points),
    latestPoint: points[points.length - 1] ?? null,
    ariaLabel: `Operation throughput chart over ${windowSeconds} seconds: ${values.length} samples, current ${current.toFixed(2)} per second, mean ${mean.toFixed(2)} per second, peak ${peak.toFixed(2)} per second.`,
  };
}
