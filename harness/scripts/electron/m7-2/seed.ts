import assert from "node:assert/strict";
import { FORBIDDEN_M69_PORTS } from "../m6-9/driver.ts";

export const M72_FIXTURE_SPEC = {
  passphrase: "m72-Electron-real-use-scratch-passphrase",
  defaultProfileName: "Default",
  secondaryProfileName: "M72 Secondary",
  projectName: "Alpha Launch",
  otherProjectName: "Beta Ops",
  tagName: "urgent",
  seriesStart: "2026-12-07",
  seriesSkippedNext: "2026-12-09",
  editableRrule: "FREQ=WEEKLY;BYDAY=MO,WE,FR",
  editableUpdatedRrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,FR",
  customRrule: "FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=4",
  tasks: {
    projectTagP1: "M72 Alpha Priority Task",
    projectOther: "M72 Alpha Backlog Task",
    otherProject: "M72 Beta Maintenance Task",
    createSeries: "M72 Create Series Task",
    editableSeries: "M72 Editable Series Task",
    skipSeries: "M72 Skip Series Task",
    customSeries: "M72 Custom Series Task",
  },
  quickAddTitle: "M72 Quick Add Task",
  importedTask: {
    external_id: "m72-import-1",
    title: "M72 Imported Task",
    priority: "P2" as const,
  },
} as const;

export type M72SeededFixtures = {
  readonly defaultProfileId: string;
  readonly credential: string;
  readonly taskIds: {
    readonly projectTagP1: string;
    readonly projectOther: string;
    readonly otherProject: string;
    readonly createSeries: string;
    readonly editableSeries: string;
    readonly skipSeries: string;
    readonly customSeries: string;
  };
};

export type M72SeriesReadback = {
  readonly createSeriesOccurrence: string | null;
  readonly editableSeriesVersion: number;
  readonly editableSeriesRrule: string | null;
  readonly skippedStatus: string;
  readonly skippedSuccessorOccurrence: string | null;
  readonly customSkippedStatus: string;
  readonly customSuccessorOccurrence: string | null;
  readonly customSuccessorRrule: string | null;
};

function assertSafeLoopbackUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new Error(`M7-2 seed requires loopback host, got ${parsed.hostname}`);
  }
  const port = Number(parsed.port);
  if (!Number.isInteger(port) || port <= 0 || FORBIDDEN_M69_PORTS.has(port)) {
    throw new Error(`Refusing unsafe M7-2 seed port ${parsed.port}`);
  }
  return parsed;
}

async function requestJson(
  url: string,
  method: "GET" | "POST",
  credential: string | undefined,
  body: unknown,
  signal: AbortSignal,
): Promise<unknown> {
  const response = await fetch(url, {
    method,
    headers: {
      ...(body !== undefined && { "content-type": "application/json" }),
      ...(credential ? { authorization: `Bearer ${credential}` } : {}),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
    signal,
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`${method} ${url} failed (${response.status}): ${detail}`);
  }
  return response.json();
}

function readTaskId(reply: unknown): string {
  const record = (reply ?? {}) as Record<string, unknown>;
  const task =
    typeof record.task === "object" && record.task !== null
      ? (record.task as Record<string, unknown>)
      : record;
  const id = task.id;
  if (typeof id !== "string" || id.length === 0) {
    throw new Error(`Expected Task id in response: ${JSON.stringify(reply)}`);
  }
  return id;
}

/** Parses `series[].recurrence.rrule` by `series.id` from a `/patches` SSE `bootstrap` event frame. */
export function parseBootstrapSeriesRrules(
  sseFrame: string,
): ReadonlyMap<string, string> {
  const firstBlock = sseFrame.split(/\r?\n\r?\n/u)[0] ?? "";
  const dataLines = firstBlock
    .split(/\r?\n/u)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).replace(/^ /u, ""));
  if (dataLines.length === 0) {
    throw new Error("Expected SSE data frame in /patches bootstrap response.");
  }
  const payload = JSON.parse(dataLines.join("\n")) as {
    readonly series?: ReadonlyArray<{
      readonly id?: unknown;
      readonly recurrence?: { readonly rrule?: unknown };
    }>;
  };
  const map = new Map<string, string>();
  for (const entry of payload.series ?? []) {
    if (
      typeof entry.id === "string" &&
      typeof entry.recurrence?.rrule === "string"
    ) {
      map.set(entry.id, entry.recurrence.rrule);
    }
  }
  return map;
}

async function readBootstrapSeriesRrules(
  origin: string,
  profileId: string,
  credential: string,
  signal: AbortSignal,
): Promise<ReadonlyMap<string, string>> {
  const response = await fetch(
    `${origin}/profiles/${encodeURIComponent(profileId)}/patches`,
    {
      method: "GET",
      headers: {
        authorization: `Bearer ${credential}`,
        accept: "text/event-stream",
      },
      signal,
    },
  );
  if (!response.ok || response.body === null) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `GET /profiles/${profileId}/patches failed (${response.status}): ${detail}`,
    );
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (!/\r?\n\r?\n/u.test(buffer)) {
      const { value, done } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: true });
      if (done) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return parseBootstrapSeriesRrules(buffer);
}

/**
 * Seeds isolated scratch Tasks, Projects, Tag, and editable/custom live Series
 * for all 16 M7-2 Electron walkthrough checks via public HTTP routes.
 */
export async function seedM72Fixtures({
  baseUrl,
  passphrase,
  signal,
}: {
  readonly baseUrl: string;
  readonly passphrase: string;
  readonly signal: AbortSignal;
}): Promise<M72SeededFixtures> {
  const origin = assertSafeLoopbackUrl(baseUrl).origin;
  const session = (await requestJson(
    `${origin}/auth/sessions`,
    "POST",
    undefined,
    { passphrase },
    signal,
  )) as Record<string, unknown>;
  const credential =
    typeof session.credential === "string" ? session.credential : "";
  assert.ok(
    credential.length > 0,
    "Expected owner credential from /auth/sessions",
  );

  const profiles = (await requestJson(
    `${origin}/profiles`,
    "GET",
    credential,
    undefined,
    signal,
  )) as ReadonlyArray<{ readonly id: string; readonly name: string }>;
  const defaultProfileId =
    profiles.find((p) => p.name === M72_FIXTURE_SPEC.defaultProfileName)?.id ??
    profiles[0]?.id ??
    "default";

  const createTask = async (payload: Record<string, unknown>) =>
    readTaskId(
      await requestJson(
        `${origin}/profiles/${encodeURIComponent(defaultProfileId)}/tasks`,
        "POST",
        credential,
        payload,
        signal,
      ),
    );
  const createSeries = async (title: string, priority: string, rrule: string) =>
    readTaskId(
      await requestJson(
        `${origin}/profiles/${encodeURIComponent(defaultProfileId)}/series`,
        "POST",
        credential,
        {
          task: {
            title,
            priority,
            scheduled_at: { kind: "date", date: M72_FIXTURE_SPEC.seriesStart },
          },
          recurrence: {
            dtstart: { kind: "date", date: M72_FIXTURE_SPEC.seriesStart },
            rrule,
            exdate: [],
          },
        },
        signal,
      ),
    );

  const projectTagP1 = await createTask({
    title: M72_FIXTURE_SPEC.tasks.projectTagP1,
    priority: "P1",
    energy: 3,
    project_name: M72_FIXTURE_SPEC.projectName,
    tag_names: [M72_FIXTURE_SPEC.tagName],
  });
  const projectOther = await createTask({
    title: M72_FIXTURE_SPEC.tasks.projectOther,
    priority: "P3",
    energy: 2,
    project_name: M72_FIXTURE_SPEC.projectName,
  });
  const otherProject = await createTask({
    title: M72_FIXTURE_SPEC.tasks.otherProject,
    priority: "P2",
    energy: 1,
    project_name: M72_FIXTURE_SPEC.otherProjectName,
  });
  const createSeriesTask = await createTask({
    title: M72_FIXTURE_SPEC.tasks.createSeries,
    priority: "P2",
    scheduled_at: { kind: "date", date: M72_FIXTURE_SPEC.seriesStart },
  });
  const editableSeries = await createSeries(
    M72_FIXTURE_SPEC.tasks.editableSeries,
    "P2",
    M72_FIXTURE_SPEC.editableRrule,
  );
  const skipSeries = await createSeries(
    M72_FIXTURE_SPEC.tasks.skipSeries,
    "P3",
    M72_FIXTURE_SPEC.editableRrule,
  );
  const customSeries = await createSeries(
    M72_FIXTURE_SPEC.tasks.customSeries,
    "P2",
    M72_FIXTURE_SPEC.customRrule,
  );

  return {
    defaultProfileId,
    credential,
    taskIds: {
      projectTagP1,
      projectOther,
      otherProject,
      createSeries: createSeriesTask,
      editableSeries,
      skipSeries,
      customSeries,
    },
  };
}

/** Verifies Store state after Checkboxes 13–16 via public HTTP readback. */
export async function verifyM72SeriesReadback({
  baseUrl,
  seeded,
  signal,
}: {
  readonly baseUrl: string;
  readonly seeded: M72SeededFixtures;
  readonly signal: AbortSignal;
}): Promise<M72SeriesReadback> {
  const origin = assertSafeLoopbackUrl(baseUrl).origin;
  const listReply = await requestJson(
    `${origin}/profiles/${encodeURIComponent(seeded.defaultProfileId)}/tasks`,
    "GET",
    seeded.credential,
    undefined,
    signal,
  );
  const tasks = Array.isArray(listReply)
    ? (listReply as readonly Record<string, unknown>[])
    : ((listReply as { readonly tasks?: readonly Record<string, unknown>[] })
        ?.tasks ?? []);
  const byTitle = (title: string) =>
    tasks.filter((task) => task.title === title);

  const createdCopies = byTitle(M72_FIXTURE_SPEC.tasks.createSeries);
  const createdOcc = createdCopies.find(
    (t) => t.occurrence !== null && t.occurrence !== undefined,
  );
  const createSeriesOccurrence =
    ((createdOcc?.occurrence as Record<string, unknown> | undefined)?.date as
      | string
      | undefined) ?? null;
  assert.equal(createSeriesOccurrence, M72_FIXTURE_SPEC.seriesStart);

  const seriesRrules = await readBootstrapSeriesRrules(
    origin,
    seeded.defaultProfileId,
    seeded.credential,
    signal,
  );

  const edited = (await requestJson(
    `${origin}/profiles/${encodeURIComponent(seeded.defaultProfileId)}/tasks/${encodeURIComponent(seeded.taskIds.editableSeries)}`,
    "GET",
    seeded.credential,
    undefined,
    signal,
  )) as Record<string, unknown>;
  const editableSeriesId = (
    edited.occurrence as Record<string, unknown> | undefined
  )?.series_id;
  const editableSeriesVersion = Number(edited.version);
  const editableSeriesRrule =
    typeof editableSeriesId === "string"
      ? (seriesRrules.get(editableSeriesId) ?? null)
      : null;
  assert.ok(editableSeriesVersion >= 2);
  assert.equal(editableSeriesRrule, M72_FIXTURE_SPEC.editableUpdatedRrule);

  const skippedGroup = byTitle(M72_FIXTURE_SPEC.tasks.skipSeries);
  const skippedOrig = skippedGroup.find(
    (t) => t.id === seeded.taskIds.skipSeries,
  );
  const skippedSucc = skippedGroup.find(
    (t) => t.id !== seeded.taskIds.skipSeries,
  );
  assert.equal(skippedOrig?.status, "cancelled");
  const skippedSuccessorOccurrence =
    ((skippedSucc?.occurrence as Record<string, unknown> | undefined)?.date as
      | string
      | undefined) ?? null;
  assert.equal(skippedSuccessorOccurrence, M72_FIXTURE_SPEC.seriesSkippedNext);

  const customGroup = byTitle(M72_FIXTURE_SPEC.tasks.customSeries);
  const customOrig = customGroup.find(
    (t) => t.id === seeded.taskIds.customSeries,
  );
  const customSucc = customGroup.find(
    (t) => t.id !== seeded.taskIds.customSeries,
  );
  assert.equal(customOrig?.status, "cancelled");
  const customSuccessorOccurrence =
    ((customSucc?.occurrence as Record<string, unknown> | undefined)?.date as
      | string
      | undefined) ?? null;
  assert.equal(customSuccessorOccurrence, M72_FIXTURE_SPEC.seriesSkippedNext);
  const customSeriesId = (
    customSucc?.occurrence as Record<string, unknown> | undefined
  )?.series_id;
  const customSuccessorRrule =
    typeof customSeriesId === "string"
      ? (seriesRrules.get(customSeriesId) ?? null)
      : null;
  assert.equal(customSuccessorRrule, M72_FIXTURE_SPEC.customRrule);

  return {
    createSeriesOccurrence,
    editableSeriesVersion,
    editableSeriesRrule,
    skippedStatus: String(skippedOrig?.status),
    skippedSuccessorOccurrence,
    customSkippedStatus: String(customOrig?.status),
    customSuccessorOccurrence,
    customSuccessorRrule,
  };
}
