import { expect, it } from "@effect/vitest";
import type { DiagnosticsSnapshot } from "@todo/profiler";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DiagnosticsLiveChartsGrid,
  LatencyChartCard,
  ThroughputChartCard,
} from "./diagnostics-charts.tsx";
import {
  buildLatencyChartModel,
  buildThroughputChartModel,
  CHART_VIEWBOX,
  computeQuantile,
  computeRollingMean,
  niceAxisMax,
  sanitizeSamples,
} from "./diagnostics-charts-model.ts";

async function loadLocalText(relativePath: string): Promise<string> {
  const url = new URL(relativePath, import.meta.url);
  const mod = (
    globalThis as {
      readonly process?: {
        readonly getBuiltinModule?: (id: string) => {
          readFileSync(u: URL, enc: "utf8"): string;
        };
      };
    }
  ).process?.getBuiltinModule?.("node:fs");
  return mod ? mod.readFileSync(url, "utf8") : (await fetch(url)).text();
}

function assertCleanSvgPath(path: string) {
  expect(path.startsWith("M ")).toBe(true);
  expect(path).not.toMatch(/NaN|Infinity|undefined/u);
}

function makeSnapshot(): DiagnosticsSnapshot {
  return {
    generated_at: "2026-11-24T12:00:00.000Z" as never,
    poll_interval_ms: 1000,
    runtime: {
      version: "0.9.4",
      started_at: "2026-11-24T10:00:00.000Z" as never,
      uptime_seconds: 120,
      memory_bytes: 52_000_000,
    },
    profiles: [{ id: "work" as never, name: "Work" }],
    deleted_profiles: [],
    storage: {
      database_bytes: 1_048_576,
      wal_bytes: 4096,
      snapshot_bytes: 65_536,
      external_id_tasks: 5,
      attachments: 3,
      attachment_store_bytes: 24_576,
      last_snapshot: null,
      restore_generation: "gen-1",
      journal_pending: false,
      tables: [{ name: "operations", count: 99 }],
      entities: [
        {
          profile: "work" as never,
          tasks: 18,
          projects: 3,
          tags: 4,
          series: 2,
          occurrences: 8,
        },
      ],
    },
    operations: {
      total: 320,
      committed: 310,
      rejected: 10,
      window_seconds: 60,
      per_second: 3.5,
      samples: [1, 4, 2],
      recent: [],
    },
    clients: [],
    credentials: [],
    errors: [],
    latency: {
      window_seconds: 300,
      capacity: 2048,
      routes: [],
      samples: [1.2, 4.5, 25.4],
    },
    scheduler: {
      next_wake_at: null,
      pending_reminders: 0,
      last_reminder_fired: null,
    },
    omitted: {},
  };
}

it("sanitizes samples, computes quantiles, rolling means, and axis bounds cleanly", () => {
  expect(
    sanitizeSamples([1.5, -2, Number.NaN, Number.POSITIVE_INFINITY, 0, 8.2]),
  ).toEqual([1.5, 0, 8.2]);

  expect(computeQuantile([], 0.99)).toBeNull();
  expect(computeQuantile([1, 2, 10, 50, 100], 0.99)).toBe(100);
  expect(computeQuantile([1, 2, 10, 50, 100], 0.5)).toBe(10);
  expect(computeQuantile([4, 8, 12], -1)).toBe(4);
  expect(computeQuantile([4, 8, 12], 2)).toBe(12);

  expect(computeRollingMean([], 5)).toEqual([]);
  expect(computeRollingMean([2, 4, 6, 8, 10, 12], 3)).toEqual([
    2, 3, 4, 6, 8, 10,
  ]);

  expect(niceAxisMax(0)).toBe(1);
  expect(niceAxisMax(Number.NaN)).toBe(1);
  expect(niceAxisMax(0.8)).toBe(1);
  expect(niceAxisMax(1.4)).toBe(2);
  expect(niceAxisMax(3.2)).toBe(5);
  expect(niceAxisMax(7.1)).toBe(10);
  expect(niceAxisMax(25.4)).toBe(50);
});

it("builds latency chart models across empty, single-sample, and multi-sample inputs", () => {
  const empty = buildLatencyChartModel([], 300);
  expect(empty.hasData).toBe(false);
  expect(empty.count).toBe(0);
  expect(empty.min).toBeNull();
  expect(empty.mean).toBeNull();
  expect(empty.p99).toBeNull();
  expect(empty.max).toBeNull();
  expect(empty.latest).toBeNull();
  expect(empty.meanY).toBeNull();
  expect(empty.peakPoint).toBeNull();
  expect(empty.latestPoint).toBeNull();
  expect(empty.points).toEqual([]);
  expect(empty.samplePath).toBe("");
  expect(empty.areaPath).toBe("");
  expect(empty.rollingMeanPath).toBe("");
  expect(empty.ariaLabel).toContain("300 seconds: no samples recorded");

  const single = buildLatencyChartModel([4.2], 300);
  expect(single.hasData).toBe(true);
  expect(single.count).toBe(1);
  expect(single.min).toBe(4.2);
  expect(single.max).toBe(4.2);
  expect(single.p99).toBe(4.2);
  expect(single.yMax).toBe(5);
  assertCleanSvgPath(single.samplePath);
  assertCleanSvgPath(single.areaPath);
  assertCleanSvgPath(single.rollingMeanPath);

  const multi = buildLatencyChartModel([1.2, 4.5, 25.4, Number.NaN], 300);
  expect(multi.hasData).toBe(true);
  expect(multi.count).toBe(3);
  expect(multi.min).toBe(1.2);
  expect(multi.max).toBe(25.4);
  expect(multi.p99).toBe(25.4);
  expect(multi.latest).toBe(25.4);
  expect(multi.yMax).toBe(50);
  expect(multi.yTicks.map((tick) => tick.value)).toEqual([0, 25, 50]);
  expect(multi.peakPoint?.value).toBe(25.4);
  expect(multi.latestPoint?.index).toBe(2);
  expect(multi.meanY).not.toBeNull();
  assertCleanSvgPath(multi.samplePath);
  assertCleanSvgPath(multi.areaPath);
  assertCleanSvgPath(multi.rollingMeanPath);
});

it("builds throughput chart models across empty, single-sample, and multi-sample inputs", () => {
  const empty = buildThroughputChartModel([], -1, 60);
  expect(empty.hasData).toBe(false);
  expect(empty.count).toBe(0);
  expect(empty.current).toBe(0);
  expect(empty.mean).toBeNull();
  expect(empty.peak).toBeNull();
  expect(empty.linePath).toBe("");
  expect(empty.areaPath).toBe("");
  expect(empty.ariaLabel).toContain("no historical samples");

  const single = buildThroughputChartModel([0.5], 1.2, 60);
  expect(single.hasData).toBe(true);
  expect(single.count).toBe(1);
  expect(single.current).toBe(1.2);
  expect(single.mean).toBe(0.5);
  expect(single.peak).toBe(0.5);
  expect(single.yMax).toBe(2);
  assertCleanSvgPath(single.linePath);
  assertCleanSvgPath(single.areaPath);

  const multi = buildThroughputChartModel([1, 4, 2], 3.5, 60);
  expect(multi.hasData).toBe(true);
  expect(multi.count).toBe(3);
  expect(multi.current).toBe(3.5);
  expect(multi.peak).toBe(4);
  expect(multi.yMax).toBe(5);
  expect(multi.peakPoint?.value).toBe(4);
  expect(multi.latestPoint?.value).toBe(2);
  expect(multi.peakY).not.toBeNull();
  expect(multi.meanY).not.toBeNull();
  if (multi.peakY !== null && multi.meanY !== null) {
    expect(multi.peakY).toBeLessThanOrEqual(multi.meanY);
  }
  assertCleanSvgPath(multi.linePath);
  assertCleanSvgPath(multi.areaPath);
});

it("renders empty and populated LatencyChartCard, ThroughputChartCard, and DiagnosticsLiveChartsGrid SVG markup", () => {
  const emptyLatencyHtml = renderToStaticMarkup(
    <LatencyChartCard samples={[]} windowSeconds={300} />,
  );
  expect(emptyLatencyHtml).toContain("diagnostics-chart-empty");
  expect(emptyLatencyHtml).toContain(
    "No request latency samples recorded yet.",
  );
  expect(emptyLatencyHtml).not.toContain("<svg");

  const emptyThroughputHtml = renderToStaticMarkup(
    <ThroughputChartCard samples={[]} currentRate={0} windowSeconds={60} />,
  );
  expect(emptyThroughputHtml).toContain("diagnostics-chart-empty");
  expect(emptyThroughputHtml).toContain(
    "No operation throughput samples recorded yet.",
  );
  expect(emptyThroughputHtml).not.toContain("<svg");

  const gridHtml = renderToStaticMarkup(
    <DiagnosticsLiveChartsGrid snapshot={makeSnapshot()} />,
  );
  expect(gridHtml).toContain("diagnostics-charts-grid");
  expect(gridHtml).toContain("Request latency trend");
  expect(gridHtml).toContain("Operation load");
  expect(gridHtml).toContain(
    `viewBox="0 0 ${CHART_VIEWBOX.width} ${CHART_VIEWBOX.height}"`,
  );
  expect(gridHtml).toContain('data-series="latency"');
  expect(gridHtml).toContain('data-series="rolling"');
  expect(gridHtml).toContain('data-series="throughput"');
  expect(gridHtml).toContain('data-series="peak"');
  expect(gridHtml).toContain('data-tone="danger"');
  expect(gridHtml).toContain("-300s");
  expect(gridHtml).toContain("-60s");
  expect(gridHtml).toContain(">Now<");
  expect(gridHtml).not.toMatch(/NaN|undefined/u);
});

it("keeps chart CSS tokens, ARIA roles, file sizes, and machine-path hygiene compliant", async () => {
  const [indexCss, chartsCss, diagCss, chartsTsx, windowAppTsx, modelTs] =
    await Promise.all([
      loadLocalText("../index.css"),
      loadLocalText("./diagnostics-charts.css"),
      loadLocalText("./diagnostics.css"),
      loadLocalText("./diagnostics-charts.tsx"),
      loadLocalText("./diagnostics-window-app.tsx"),
      loadLocalText("./diagnostics-charts-model.ts"),
    ]);

  const definedTokens = new Set(
    [...indexCss.matchAll(/(--[a-z0-9-]+)\s*:/giu)].map((match) => match[1]),
  );

  for (const css of [chartsCss, diagCss]) {
    expect(css).not.toMatch(/--(?:popover|warning|tint-warning|chart-6)/u);
    for (const match of css.matchAll(/var\((--[a-z0-9-]+)\)/giu)) {
      const token = match[1];
      expect(definedTokens.has(token)).toBe(true);
    }
  }

  for (const source of [chartsTsx, windowAppTsx, modelTs]) {
    expect(source).not.toMatch(
      /role=["'](?:dialog|tablist|tab|tabpanel|switch)["']/u,
    );
    expect(source).not.toMatch(/\/(?:Users|home)\//u);
    expect(source.split("\n").length).toBeLessThan(600);
  }
});
