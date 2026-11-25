import assert from "node:assert/strict";
import { readFrames } from "../../../src/sse/frames.ts";
import { displayAllTaskIds, type Report, type Task } from "../m4-9/fixture.ts";
import settings from "./fixtures.json";

export type FixtureName = "ordinary" | "large";
export const profileName = "M5-9 Bench";
export const fixtureNames = ["ordinary", "large"] as const;

type Position = { generation: string; seq: number };
type Cut = {
  kind: "bootstrap";
  cursor: string;
  through: Position;
  tasks: Task[];
  view_clock: { day: string; time_zone: string; now: string };
  catalog: { views: { all: { name: string; task_ids: string[] }[] } };
};

export interface SeedTaskSpec {
  readonly key: string;
  readonly kind: "task" | "series";
  readonly title: string;
  readonly priority: "P1" | "P2" | "P3" | "P4";
  readonly project_name: string;
  readonly tag_names: readonly string[];
  readonly energy?: number;
  readonly due_at?: { readonly kind: "date"; readonly date: string };
  readonly recurrence?: {
    readonly dtstart: { readonly kind: "date"; readonly date: string };
    readonly rrule: string;
    readonly exdate: readonly never[];
  };
  readonly transition?: "complete" | "cancel" | null;
}

export interface SeedEdgeSpec {
  readonly dependentKey: string;
  readonly blockerKey: string;
}

export interface Wave1SeedPlan {
  readonly fixture: FixtureName;
  readonly tasks: readonly SeedTaskSpec[];
  readonly edges: readonly SeedEdgeSpec[];
  readonly anchorKeys: {
    readonly viewTask: string;
    readonly dueTask: string;
    readonly energyTask: string;
    readonly blockerTask: string;
    readonly seriesTask: string;
    readonly depRoot: string;
    readonly depInitial: string;
    readonly depCandidate: string;
    readonly graphKeys: readonly string[];
  };
}

export interface SeededWave1 {
  readonly created: readonly Task[];
  readonly all: readonly string[];
  readonly spotlightDueTitle: string;
  readonly viewProject: string;
  readonly filterTag: string;
  readonly seriesTask: Task;
  readonly depRoot: Task;
  readonly depCandidate: Task;
  readonly graphRoot: Task;
  readonly graphNeighbor: Task;
  readonly graphChainLength: number;
  anchorAfterSignIn: () => Promise<void>;
  secondSignIn: () => Promise<void>;
}

/** Shift an ISO YYYY-MM-DD calendar day in UTC by `deltaDays`. */
export function shiftIsoDay(day: string, deltaDays: number): string {
  const [y, m, d] = day.split("-").map(Number);
  assert.ok(y && m && d, `Invalid ISO day: ${day}`);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

/** Build the deterministic Wave 1 task and dependency graph plan for a fixture size. */
export function buildWave1SeedPlan(
  name: FixtureName,
  today: string,
): Wave1SeedPlan {
  const config = settings[name];
  const yesterday = shiftIsoDay(today, -1);
  const nextWeek = shiftIsoDay(today, 7);
  const graphCount = config.graphChainLength;

  const anchors: SeedTaskSpec[] = [
    {
      key: "view-anchor",
      kind: "task",
      title: "View Switch Anchor",
      priority: "P2",
      project_name: "Project 1",
      tag_names: ["Tag 1"],
    },
    {
      key: "spotlight-due",
      kind: "task",
      title: "Wave Due Anchor",
      priority: "P1",
      project_name: "Project 1",
      tag_names: ["Tag 1"],
      energy: 1,
      due_at: { kind: "date", date: yesterday },
    },
    {
      key: "spotlight-energy",
      kind: "task",
      title: "Wave Energy Anchor",
      priority: "P2",
      project_name: "Project 2",
      tag_names: ["Tag 2"],
      energy: 5,
    },
    {
      key: "spotlight-blocker",
      kind: "task",
      title: "Wave Blocker Anchor",
      priority: "P2",
      project_name: "Project 2",
      tag_names: ["Tag 2"],
      energy: 1,
    },
    {
      key: "spotlight-leaf-1",
      kind: "task",
      title: "Wave Blocked Leaf 1",
      priority: "P3",
      project_name: "Project 2",
      tag_names: ["Tag 2"],
    },
    {
      key: "spotlight-leaf-2",
      kind: "task",
      title: "Wave Blocked Leaf 2",
      priority: "P3",
      project_name: "Project 2",
      tag_names: ["Tag 2"],
    },
    {
      key: "series-anchor",
      kind: "series",
      title: "Wave Series Anchor",
      priority: "P2",
      project_name: "Project 1",
      tag_names: ["Tag 1"],
      recurrence: {
        dtstart: { kind: "date", date: nextWeek },
        rrule: "FREQ=DAILY",
        exdate: [],
      },
    },
    {
      key: "dep-root",
      kind: "task",
      title: "Wave Dep Root",
      priority: "P2",
      project_name: "Project 1",
      tag_names: ["Tag 1"],
    },
    {
      key: "dep-initial",
      kind: "task",
      title: "Wave Dep Initial Anchor",
      priority: "P3",
      project_name: "Project 3",
      tag_names: ["Tag 3"],
    },
    {
      key: "dep-candidate",
      kind: "task",
      title: "Wave Dep Candidate",
      priority: "P2",
      project_name: "Project 3",
      tag_names: ["Tag 3"],
    },
  ];

  const graphKeys: string[] = [];
  for (let index = 0; index < graphCount; index++) {
    const key = `graph-${index}`;
    graphKeys.push(key);
    anchors.push({
      key,
      kind: "task",
      title: `Wave Graph ${index}`,
      priority: "P2",
      project_name: "Project 1",
      tag_names: ["Tag 1"],
      energy: 1,
    });
  }

  assert.ok(anchors.length <= config.tasks, `${name} tasks < anchor count`);
  const fillerCount = config.tasks - anchors.length;
  const fillers: SeedTaskSpec[] = [];
  const priorities = ["P1", "P2", "P3", "P4"] as const;
  for (let index = 0; index < fillerCount; index++) {
    const due = new Date(Date.UTC(2030, 0, index + 1))
      .toISOString()
      .slice(0, 10);
    const transition =
      index % 5 === 4 ? (index % 2 === 1 ? "complete" : "cancel") : null;
    fillers.push({
      key: `filler-${index}`,
      kind: "task",
      title: `Bench ${String(index).padStart(4, "0")}`,
      priority: priorities[index % 4] ?? "P2",
      project_name: `Project ${(index % config.projectCount) + 1}`,
      tag_names: [
        `Tag ${(index % config.tagCount) + 1}`,
        `Lane ${(index % 3) + 1}`,
      ],
      ...(index % 3 === 0 ? { due_at: { kind: "date", date: due } } : {}),
      transition,
    });
  }

  const edges: SeedEdgeSpec[] = [
    { dependentKey: "spotlight-leaf-1", blockerKey: "spotlight-blocker" },
    { dependentKey: "spotlight-leaf-2", blockerKey: "spotlight-blocker" },
    { dependentKey: "dep-root", blockerKey: "dep-initial" },
  ];
  for (let index = 0; index < graphKeys.length - 1; index++) {
    const dependentKey = graphKeys[index];
    const blockerKey = graphKeys[index + 1];
    assert.ok(dependentKey && blockerKey);
    edges.push({ dependentKey, blockerKey });
  }

  return {
    fixture: name,
    tasks: [...anchors, ...fillers],
    edges,
    anchorKeys: {
      viewTask: "view-anchor",
      dueTask: "spotlight-due",
      energyTask: "spotlight-energy",
      blockerTask: "spotlight-blocker",
      seriesTask: "series-anchor",
      depRoot: "dep-root",
      depInitial: "dep-initial",
      depCandidate: "dep-candidate",
      graphKeys,
    },
  };
}

const byId = (a: Pick<Task, "id">, b: Pick<Task, "id">) =>
  a.id.localeCompare(b.id);

export async function seedWave1(
  port: number,
  passphrase: string,
  name: FixtureName,
  signal: AbortSignal,
  report: Report,
): Promise<SeededWave1> {
  const origin = `http://127.0.0.1:${port}`;
  let token: string | undefined;
  async function request(
    path: string,
    options: {
      method?: string;
      body?: object;
      headers?: HeadersInit;
      signal?: AbortSignal;
    } = {},
  ) {
    const headers = new Headers(options.headers);
    if (token) headers.set("authorization", `Bearer ${token}`);
    if (options.body) headers.set("content-type", "application/json");
    const response = await fetch(origin + path, {
      method: options.method ?? "GET",
      headers,
      ...(options.body && { body: JSON.stringify(options.body) }),
      redirect: "error",
      signal: options.signal ?? signal,
    });
    assert.equal(response.status, 200, `${options.method ?? "GET"} ${path}`);
    return response;
  }

  const auth = await (
    await request("/auth/sessions", {
      method: "POST",
      body: { passphrase },
    })
  ).json();
  assert.match(auth.credential, /^ses_[\da-f]{64}$/u);
  token = auth.credential;

  const profiles = await (await request("/profiles")).json();
  const profile = profiles.find(
    (candidate: { name: string }) => candidate.name === profileName,
  );
  assert.ok(profile?.id);
  const path = `/profiles/${encodeURIComponent(profile.id)}`;

  async function readCut(): Promise<Cut> {
    const abort = new AbortController();
    const response = await request(`${path}/patches`, {
      signal: AbortSignal.any([
        signal,
        abort.signal,
        AbortSignal.timeout(15_000),
      ]),
      headers: { Accept: "text/event-stream" },
    });
    assert.ok(response.body);
    const reader = response.body.getReader();
    async function* chunks() {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) return;
        yield chunk.value;
      }
    }
    const stream = readFrames(chunks(), 16 * 1024 * 1024);
    try {
      const { value, done } = await stream.next();
      assert.ok(!done && value && value.frame.event === "bootstrap");
      const bootstrap = value.frame.data as unknown as Cut;
      assert.equal(bootstrap.cursor, value.frame.id);
      return bootstrap;
    } finally {
      abort.abort();
      await stream.return(undefined);
      await reader.cancel().catch(() => undefined);
    }
  }

  const initialCut = await readCut();
  const plan = buildWave1SeedPlan(name, initialCut.view_clock.day);
  const byKey = new Map<string, Task>();
  const created: Task[] = [];

  for (const spec of plan.tasks) {
    const body =
      spec.kind === "series" && spec.recurrence
        ? {
            task: {
              title: spec.title,
              priority: spec.priority,
              project_name: spec.project_name,
              tag_names: spec.tag_names,
            },
            recurrence: spec.recurrence,
          }
        : {
            title: spec.title,
            priority: spec.priority,
            project_name: spec.project_name,
            tag_names: spec.tag_names,
            ...(spec.energy !== undefined ? { energy: spec.energy } : {}),
            ...(spec.due_at ? { due_at: spec.due_at } : {}),
          };
    const route = spec.kind === "series" ? `${path}/series` : `${path}/tasks`;
    const row: Task = await (
      await request(route, { method: "POST", body })
    ).json();
    let current = row;
    if (spec.transition) {
      current = await (
        await request(`${path}/tasks/${row.id}/transition`, {
          method: "POST",
          body: { action: spec.transition, from_version: current.version },
        })
      ).json();
    }
    byKey.set(spec.key, current);
    created.push(current);
  }

  for (const edge of plan.edges) {
    const dependent = byKey.get(edge.dependentKey);
    const blocker = byKey.get(edge.blockerKey);
    assert.ok(dependent && blocker);
    const edgeReply = (await (
      await request(`${path}/tasks/${dependent.id}/dependencies`, {
        method: "POST",
        body: { blocker_id: blocker.id, from_version: dependent.version },
      })
    ).json()) as { to_version: number };
    const updated = { ...dependent, version: edgeReply.to_version };
    byKey.set(edge.dependentKey, updated);
    const slot = created.findIndex((item) => item.id === dependent.id);
    if (slot >= 0) created[slot] = updated;
  }

  const cut = await readCut();
  assert.deepEqual(
    cut.tasks.map(({ id, version }) => ({ id, version })).sort(byId),
    created.map(({ id, version }) => ({ id, version })).sort(byId),
  );
  const all = displayAllTaskIds(cut.catalog.views.all);
  report({
    kind: "fixture",
    name,
    profileId: profile.id,
    through: cut.through,
    cursor: cut.cursor,
    clock: cut.view_clock,
    totalTasks: created.length,
    edges: plan.edges.length,
  });

  const requireTask = (key: string) => {
    const task = byKey.get(key);
    assert.ok(task, `Missing seeded task ${key}`);
    return task;
  };
  const seriesTask = requireTask(plan.anchorKeys.seriesTask);
  const depRoot = requireTask(plan.anchorKeys.depRoot);
  const depCandidate = requireTask(plan.anchorKeys.depCandidate);
  const graphRoot = requireTask(plan.anchorKeys.graphKeys[0] ?? "");
  const graphNeighbor = requireTask(plan.anchorKeys.graphKeys[1] ?? "");

  return {
    created,
    all,
    spotlightDueTitle: requireTask(plan.anchorKeys.dueTask).title,
    viewProject: "Project 1",
    filterTag: "tag 1",
    seriesTask,
    depRoot,
    depCandidate,
    graphRoot,
    graphNeighbor,
    graphChainLength: plan.anchorKeys.graphKeys.length,
    async anchorAfterSignIn() {
      const anchor = await readCut();
      assert.equal(anchor.kind, "bootstrap");
      assert.equal(anchor.through.generation, cut.through.generation);
      assert.ok(anchor.through.seq > cut.through.seq);
      report({
        kind: "authenticated-checkpoint",
        cursor: anchor.cursor,
        through: anchor.through,
      });
    },
    async secondSignIn() {
      const reply = await request("/auth/sessions", {
        method: "POST",
        body: { passphrase },
      });
      const value = (await reply.json()) as { credential?: unknown };
      assert.match(String(value.credential ?? ""), /^ses_[\da-f]{64}$/u);
      report({ kind: "control-second-session", status: reply.status });
    },
  };
}
