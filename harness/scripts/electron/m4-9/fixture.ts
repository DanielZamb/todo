import assert from "node:assert/strict";
import { readFrames, type SseFrame } from "../../../src/sse/frames.ts";
import settings from "./fixtures.json";

export type FixtureName = "ordinary" | "large";
export const profileName = "M4-9 Bench";
export const fixtureNames = ["ordinary", "large"] as const;
export type Task = {
  id: string;
  title: string;
  status: string;
  version: number;
  priority: string;
};
type Position = { generation: string; seq: number };
type Cut = {
  kind: "bootstrap";
  cursor: string;
  through: Position;
  tasks: Task[];
  view_clock: object;
  catalog: { views: { all: { name: string; task_ids: string[] }[] } };
};
type Patch = {
  kind: "patch";
  cursor: string;
  predecessor: string;
  through: Position;
  tasks: { upserted: Task[]; removed: string[] };
};
export type Edit = Pick<Task, "id" | "title" | "version">;
export type Report = (event: object) => void;
export const editorTask = (task: Edit) => ({
  id: task.id,
  title: task.title,
  version: task.version,
});

const utf8 = new TextEncoder();

function compareBytes(left: Uint8Array, right: Uint8Array): number {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
}

function compareUtf8Ids(left: string, right: string): number {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index++) {
    const a = left.charCodeAt(index);
    const b = right.charCodeAt(index);
    if (a === b) continue;
    if (a < 0x80 && b < 0x80) return a - b;
    return compareBytes(utf8.encode(left), utf8.encode(right));
  }
  return left.length - right.length;
}

/** Match Electron's unfiltered All-tasks display order without mutating server priority groups. */
export function displayAllTaskIds(
  groups: readonly { readonly task_ids: readonly string[] }[],
): string[] {
  return groups.flatMap(({ task_ids }) => [...task_ids].sort(compareUtf8Ids));
}

export async function seed(
  port: number,
  passphrase: string,
  name: FixtureName,
  signal: AbortSignal,
  report: Report,
) {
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
  const issued = await request("/auth/sessions", {
    method: "POST",
    body: { passphrase },
  });
  const auth = await issued.json();
  assert.match(auth.credential, /^ses_[\da-f]{64}$/u);
  token = auth.credential;
  const profiles = await (await request("/profiles")).json();
  const profile = profiles.find(
    (candidate: { name: string }) => candidate.name === profileName,
  );
  assert.ok(profile?.id);
  const path = `/profiles/${encodeURIComponent(profile.id)}`;
  const config = settings[name];
  const created: Task[] = [];
  for (let index = 0; index < config.tasks; index++) {
    const priority = `P${(index % 4) + 1}`;
    const title = `Bench ${String(index).padStart(4, "0")}`;
    const project = `Project ${(index % config.projectCount) + 1}`;
    const tags = [
      `Tag ${(index % config.tagCount) + 1}`,
      `Lane ${(index % 3) + 1}`,
    ];
    const due = new Date(Date.UTC(2030, 0, index + 1))
      .toISOString()
      .slice(0, 10);
    const fields = {
      title,
      priority,
      project_name: project,
      tag_names: tags,
      ...(index % 3 === 0 && { due_at: { kind: "date", date: due } }),
    };
    const row: Task = await (
      await request(`${path}/tasks`, { method: "POST", body: fields })
    ).json();
    assert.deepEqual(editorTask(row), { id: row.id, title, version: 1 });
    assert.equal(row.priority, priority);
    created.push(row);
    const transition =
      index % 5 === 4 ? (index % 2 ? "done" : "cancelled") : null;
    if (transition) {
      const closed: Task = await (
        await request(`${path}/tasks/${row.id}/transition`, {
          method: "POST",
          body: {
            action: transition === "done" ? "complete" : "cancel",
            from_version: 1,
          },
        })
      ).json();
      assert.deepEqual(editorTask(closed), { id: row.id, title, version: 2 });
      assert.equal(closed.status, transition);
      created[index] = closed;
    }
    report({
      kind: "seed-task",
      index,
      fields,
      transition,
      task: created[index],
    });
  }

  async function useStream<T>(
    cursor: string | undefined,
    use: (stream: AsyncGenerator<SseFrame>) => Promise<T>,
  ) {
    const abort = new AbortController();
    const response = await request(`${path}/patches`, {
      signal: AbortSignal.any([
        signal,
        abort.signal,
        AbortSignal.timeout(15_000),
      ]),
      headers: {
        Accept: "text/event-stream",
        ...(cursor && { "Last-Event-ID": cursor }),
      },
    });
    assert.match(
      response.headers.get("content-type") ?? "",
      /^text\/event-stream/u,
    );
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
      return await use(stream);
    } finally {
      abort.abort();
      await stream.return(undefined);
      await reader.cancel().catch(() => undefined);
    }
  }
  const readCut = () =>
    useStream(undefined, async (stream) => {
      const { value, done } = await stream.next();
      assert.ok(!done && value && value.frame.event === "bootstrap");
      const bootstrap = value.frame.data as unknown as Cut;
      assert.equal(bootstrap.cursor, value.frame.id);
      return bootstrap;
    });
  const cut = await readCut();
  assert.equal(cut.kind, "bootstrap");
  assert.deepEqual(
    cut.tasks.map(editorTask).sort(byId),
    created.map(editorTask).sort(byId),
  );
  const all = displayAllTaskIds(cut.catalog.views.all);
  const priority = cut.catalog.views.all.find(
    ({ name }) => name === "P1",
  )?.task_ids;
  assert.ok(priority);
  const membership = (tasks: Task[]) =>
    tasks.map(({ id, status }) => ({ id, status })).sort(byId);
  assert.deepEqual(membership(cut.tasks), membership(created));
  assert.deepEqual([...all].sort(), created.map(({ id }) => id).sort());
  assert.deepEqual(
    [...priority].sort(),
    created
      .filter(({ priority }) => priority === "P1")
      .map(({ id }) => id)
      .sort(),
  );
  report({
    kind: "fixture",
    name,
    profileId: profile.id,
    through: cut.through,
    cursor: cut.cursor,
    clock: cut.view_clock,
    catalog: cut.catalog,
    all,
    priority,
  });

  let checkpoint = { cursor: cut.cursor, through: cut.through };
  return {
    created,
    all,
    priority,
    async anchorAfterSignIn() {
      const anchor = await readCut();
      report({
        kind: "authenticated-checkpoint",
        prior: checkpoint,
        cut: anchor,
      });
      assert.equal(anchor.kind, "bootstrap");
      assert.equal(anchor.through.generation, cut.through.generation);
      assert.ok(anchor.through.seq > cut.through.seq);
      assert.deepEqual(
        anchor.tasks.map(editorTask).sort(byId),
        created.map(editorTask).sort(byId),
      );
      assert.deepEqual(membership(anchor.tasks), membership(created));
      assert.deepEqual(anchor.catalog.views.all, cut.catalog.views.all);
      checkpoint = { cursor: anchor.cursor, through: anchor.through };
    },
    async secondSignIn() {
      const reply = await request("/auth/sessions", {
        method: "POST",
        body: { passphrase },
      });
      const value = await reply.json();
      assert.match(value.credential, /^ses_[\da-f]{64}$/u);
      report({ kind: "control-second-session", status: reply.status });
    },
    async verifyEdits(edits: readonly Edit[]) {
      if (edits.length === 0) return;
      checkpoint = await useStream(checkpoint.cursor, async (stream) => {
        let {
          cursor: predecessor,
          through: { seq },
        } = checkpoint;
        for (const edit of edits) {
          const { value, done } = await stream.next();
          if (done || value?.frame.event !== "patch")
            report({ kind: "unexpected-replay-frame", done, value });
          assert.ok(!done && value && value.frame.event === "patch");
          const patch = value.frame.data as unknown as Patch;
          assert.equal(patch.kind, "patch");
          assert.equal(patch.cursor, value.frame.id);
          assert.equal(patch.predecessor, predecessor);
          assert.equal(patch.through.generation, cut.through.generation);
          assert.ok(
            Number.isSafeInteger(patch.through.seq) && patch.through.seq > seq,
          );
          const skippedPositions = patch.through.seq - seq - 1;
          seq = patch.through.seq;
          assert.deepEqual(patch.tasks.upserted.map(editorTask), [
            editorTask(edit),
          ]);
          if ("position" in edit)
            assert.deepEqual(patch.through, edit.position);
          assert.deepEqual(patch.tasks.removed, []);
          predecessor = patch.cursor;
          report({
            kind: "committed-patch",
            edit,
            through: patch.through,
            skippedPositions,
            frame: value.frame,
            wireData: value.wireData,
          });
        }
        return {
          cursor: predecessor,
          through: { generation: cut.through.generation, seq },
        };
      });
      const last = edits.at(-1);
      assert.ok(last);
      const task = await (await request(`${path}/tasks/${last.id}`)).json();
      assert.deepEqual(editorTask(task), editorTask(last));
      report({ kind: "committed-readback", checkpoint, task });
    },
    async controlWrites(count: number) {
      const target = created[2];
      assert.ok(target);
      const edits: Array<Edit & { position: Position }> = [];
      for (let index = 0; index < count; index++) {
        const expected: Edit = {
          id: target.id,
          title: `Replay control Version ${target.version + 1}`,
          version: target.version + 1,
        };
        const result = await (
          await request(`${path}/tasks/${target.id}`, {
            method: "PATCH",
            body: {
              changes: { title: expected.title },
              from_version: target.version,
            },
          })
        ).json();
        assert.deepEqual(editorTask(result), expected);
        target.version = expected.version;
        edits.push({ ...expected, position: result.operation_position });
        report({
          kind: "control-write",
          edit: expected,
          position: result.operation_position,
        });
      }
      return edits;
    },
    async expectExpiredOrigin() {
      await useStream(cut.cursor, async (stream) => {
        const { value, done } = await stream.next();
        report({ kind: "expired-origin-control", done, value });
        assert.ok(!done && value && value.frame.event === "reset");
        assert.deepEqual(value.frame.data, {
          kind: "reset",
          reason: "replay_expired",
        });
      });
    },
  };
}
const byId = (a: Pick<Task, "id">, b: Pick<Task, "id">) =>
  a.id.localeCompare(b.id);
