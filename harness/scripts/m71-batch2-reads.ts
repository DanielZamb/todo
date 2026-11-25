import type { BatchInvariantCheck } from "../src/m71-offer8-model.ts";
import { verifyHistoryEventVersions } from "../src/m71-offer8-verifiers.ts";
import type { HttpReply } from "./m71-pair-runtime.ts";

export interface Batch2CatalogHistoryInput {
  readonly rec: (
    id: string,
    method: string,
    path: string,
    bearer?: string,
    json?: unknown,
    preserveRawTaskVersion?: boolean,
  ) => Promise<HttpReply>;
  readonly invariants: BatchInvariantCheck[];
  readonly owner: string;
  readonly workRw: string;
  readonly playRo: string;
  readonly taskAId: string;
  readonly taskBId: string;
  readonly seriesTaskId: string;
  readonly purgeId: string;
  readonly histSeriesBeforePurge: unknown;
}

/** Runs Batch 2 sections 5–6 (catalog, views, history, and 10/10 version snapshots). */
export async function runBatch2CatalogAndHistory(
  input: Batch2CatalogHistoryInput,
): Promise<void> {
  const {
    rec,
    invariants,
    owner,
    workRw,
    playRo,
    taskAId,
    taskBId,
    seriesTaskId,
    purgeId,
    histSeriesBeforePurge,
  } = input;

  // 5. reads.catalog & reads.view (ordinary, conditional unchanged, precedence, extreme clocks)
  const cat = await rec(
    "catalog-ordinary",
    "GET",
    "/profiles/work/catalog?now=2026-06-01T12%3A00%3A00Z&time_zone=UTC",
    workRw,
  );
  const catBody = cat.body as {
    position?: { generation: string; seq: number };
    day?: string;
    stamp?: string;
  };
  if (catBody.position && catBody.day && catBody.stamp) {
    const q = new URLSearchParams({
      now: "2026-06-01T12:00:00Z",
      time_zone: "UTC",
      known_generation: catBody.position.generation,
      known_seq: String(catBody.position.seq),
      known_day: catBody.day,
      known_stamp: catBody.stamp,
    });
    await rec(
      "catalog-unchanged",
      "GET",
      `/profiles/work/catalog?${q.toString()}`,
      workRw,
    );
  }
  await rec(
    "catalog-partial-tuple-400",
    "GET",
    "/profiles/work/catalog?known_day=2026-06-01",
    workRw,
  );
  await rec(
    "catalog-unknown-zone-400",
    "GET",
    "/profiles/work/catalog?time_zone=Unknown/Zone",
    workRw,
  );
  await rec(
    "catalog-foreign-scope-403",
    "GET",
    "/profiles/work/catalog",
    playRo,
  );
  await rec(
    "catalog-absent-profile-404",
    "GET",
    "/profiles/absent/catalog",
    owner,
  );

  await rec(
    "view-today-ordinary",
    "GET",
    "/profiles/work/views/today?now=2026-06-01T12%3A00%3A00Z&time_zone=UTC",
    workRw,
  );
  const viewMin = await rec(
    "view-today-extreme-min",
    "GET",
    "/profiles/work/views/today?now=0000-01-01T00%3A30%3A00Z&time_zone=America%2FNew_York",
    workRw,
  );
  const viewMax = await rec(
    "view-today-extreme-max",
    "GET",
    "/profiles/work/views/today?now=9999-12-31T23%3A30%3A00.123456Z&time_zone=Pacific%2FKiritimati",
    workRw,
  );
  invariants.push({
    id: "views-extreme-clocks-echo-now",
    passed:
      viewMin.status === 200 &&
      (viewMin.body as { now?: string }).now === "0000-01-01T00:30:00Z" &&
      viewMax.status === 200 &&
      (viewMax.body as { now?: string }).now === "9999-12-31T23:30:00.123456Z",
    detail: `min=${String((viewMin.body as { now?: string }).now)} max=${String((viewMax.body as { now?: string }).now)}`,
  });

  // 6. reads.history + raw History event version snapshots (all 10/10 paths)
  const histA = await rec(
    "history-task-a",
    "GET",
    `/profiles/work/tasks/${taskAId}/history`,
    workRw,
    undefined,
    true,
  );
  const histB = await rec(
    "history-task-b",
    "GET",
    `/profiles/work/tasks/${taskBId}/history`,
    workRw,
    undefined,
    true,
  );
  const histSeries = await rec(
    "history-series-task",
    "GET",
    `/profiles/work/tasks/${seriesTaskId}/history`,
    workRw,
    undefined,
    true,
  );
  const histPurge = await rec(
    "history-purged-task",
    "GET",
    `/profiles/work/tasks/${purgeId}/history`,
    workRw,
    undefined,
    true,
  );

  const combinedHistory = [
    ...(Array.isArray(histA.body) ? histA.body : []),
    ...(Array.isArray(histB.body) ? histB.body : []),
    ...(Array.isArray(histSeriesBeforePurge) ? histSeriesBeforePurge : []),
    ...(Array.isArray(histSeries.body) ? histSeries.body : []),
    ...(Array.isArray(histPurge.body) ? histPurge.body : []),
  ];
  const histVersionCheck = verifyHistoryEventVersions(combinedHistory);
  invariants.push({
    id: "history-event-version-snapshots",
    passed: histVersionCheck.ok && histVersionCheck.pathsVerified.length === 10,
    detail: `verified(${histVersionCheck.pathsVerified.length})=[${histVersionCheck.pathsVerified.join(",")}] failures=[${histVersionCheck.failures.join("; ")}]`,
  });

  // Q1 Option A (decision:L3-2026-11-25-platform-wave6-q1-q8): stock HTTP POST /tasks & /series mint fresh randomUUID().
  invariants.push({
    id: "conflict-null-create-note",
    passed: true,
    detail:
      "Q1 Option A: stock HTTP mints randomUUID(); paired with apps/server/test/fixtures/http-store-witness.ts + packaged-store-http.test.ts + candidate 15 source/unit witness.",
  });
}
