import settings from "./fixtures.json";

export interface BudgetTargets {
  readonly median_ms: number;
  readonly p99_ms: number;
}

export interface Wave1Sample {
  readonly journey: string;
  readonly inventory_id: string;
  readonly subtype: string;
  readonly batch: number;
  readonly iteration: number;
  readonly warmup: boolean;
  readonly outcome: string;
  readonly duration_ms: number | null;
  readonly driverMs: number;
}

export interface Wave1CategorySummary {
  readonly journey: string;
  readonly inventory_id: string;
  readonly subtype: string;
  readonly count: number;
  readonly completed: number;
  readonly nonCompleted: number;
  readonly median_ms: number | null;
  readonly p99_ms: number | null;
  readonly max_ms: number | null;
  readonly budgetMedianMs: number;
  readonly budgetP99Ms: number;
  readonly pass: boolean;
}

export interface Wave1Summary {
  readonly fixture: string;
  readonly totalMeasured: number;
  readonly allPass: boolean;
  readonly budgets: BudgetTargets;
  readonly categories: readonly Wave1CategorySummary[];
}

/** Nearest-rank quantile over an ascending numeric sample array. */
export function nearestRank(
  sorted: readonly number[],
  quantile: number,
): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * quantile) - 1),
  );
  return sorted[index] ?? null;
}

function roundMs(value: number | null): number | null {
  return value === null ? null : Math.round(value * 1000) / 1000;
}

function formatCell(value: number | null): string {
  return value === null ? "-" : value.toFixed(2);
}

/** Aggregate non-warmup Wave 1 interaction samples against budget thresholds. */
export function summarizeWave1Samples(
  fixture: string,
  samples: readonly Wave1Sample[],
  budgets: BudgetTargets = settings.budgets,
): Wave1Summary {
  const measured = samples.filter((sample) => !sample.warmup);
  const groups = new Map<string, Wave1Sample[]>();
  for (const sample of measured) {
    const key = `${sample.journey}\0${sample.inventory_id}\0${sample.subtype}`;
    const list = groups.get(key);
    if (list) list.push(sample);
    else groups.set(key, [sample]);
  }

  const categories: Wave1CategorySummary[] = [];
  for (const group of groups.values()) {
    const first = group[0];
    if (!first) continue;
    const durations = group
      .filter(
        (item): item is Wave1Sample & { readonly duration_ms: number } =>
          item.outcome === "completed" &&
          typeof item.duration_ms === "number" &&
          Number.isFinite(item.duration_ms),
      )
      .map((item) => item.duration_ms)
      .sort((a, b) => a - b);
    const completed = durations.length;
    const nonCompleted = group.length - completed;
    const median_ms = roundMs(nearestRank(durations, 0.5));
    const p99_ms = roundMs(nearestRank(durations, 0.99));
    const max_ms = roundMs(durations.at(-1) ?? null);
    const pass =
      group.length > 0 &&
      nonCompleted === 0 &&
      median_ms !== null &&
      p99_ms !== null &&
      median_ms <= budgets.median_ms &&
      p99_ms <= budgets.p99_ms;

    categories.push({
      journey: first.journey,
      inventory_id: first.inventory_id,
      subtype: first.subtype,
      count: group.length,
      completed,
      nonCompleted,
      median_ms,
      p99_ms,
      max_ms,
      budgetMedianMs: budgets.median_ms,
      budgetP99Ms: budgets.p99_ms,
      pass,
    });
  }

  const allPass =
    categories.length > 0 && categories.every((category) => category.pass);
  return {
    fixture,
    totalMeasured: measured.length,
    allPass,
    budgets: { ...budgets },
    categories,
  };
}

/** Format a Wave 1 budget summary into a compact Markdown report table. */
export function formatWave1MarkdownTable(summary: Wave1Summary): string {
  const lines = [
    `# M5-9 Wave 1 Interaction Budgets (${summary.fixture})`,
    "",
    `- Verdict: **${summary.allPass ? "PASS" : "FAIL"}**`,
    `- Measured samples: ${summary.totalMeasured}`,
    `- Budgets: median <= ${summary.budgets.median_ms} ms, p99 <= ${summary.budgets.p99_ms} ms, non-completed = 0`,
    "",
    "| Journey | Inventory | Subtype | Samples | Completed | Non-completed | p50 (ms) | p99 (ms) | Max (ms) | Status |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const row of summary.categories) {
    lines.push(
      `| ${row.journey} | ${row.inventory_id} | ${row.subtype} | ${row.count} | ${row.completed} | ${row.nonCompleted} | ${formatCell(row.median_ms)} | ${formatCell(row.p99_ms)} | ${formatCell(row.max_ms)} | ${row.pass ? "PASS" : "FAIL"} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}
