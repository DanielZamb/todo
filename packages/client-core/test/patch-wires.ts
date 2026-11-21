import { Cursor, ViewClock } from "@todo/contract";
import { Profile, Task } from "@todo/domain";
import { Schema } from "effect";
import { edited } from "../../contract/test/fixture/data.ts";
import { buildBootstrap, buildPatch } from "../../sync/src/patch/build.ts";
import { deriveProfile } from "../../sync/src/projection/derive.ts";

const now = "2026-11-21T12:00:00Z";
const day = "2026-11-21";
const next = "2026-11-22";
const profile = Schema.decodeUnknownSync(Profile)({
  id: "planning/Review + South",
  name: "Review",
  created_at: now,
  updated_at: now,
});
const view_clock = Schema.decodeUnknownSync(ViewClock)({
  now,
  day,
  time_zone: "UTC",
});
const decodeTask = Schema.decodeUnknownSync(Task);
const cursor = Schema.decodeUnknownSync(Cursor);

const derive = (tasks: readonly Task[]) =>
  deriveProfile({
    profile,
    view_clock,
    tasks,
    dependencies: [],
    projects: [],
    tags: [],
    series: [],
  });
const note = (id: string, title: string, description: string | null) =>
  decodeTask({
    ...edited,
    id,
    title,
    description,
    profile_id: profile.id,
    created_at: now,
    updated_at: now,
    version: 1,
    energy: 2,
    due_at: { kind: "date", date: next },
  });

export const patchProfile = profile.id;
export const before = {
  ...derive([note("draft", "Review café 📝", null)]),
  cursor: cursor("cut.a+/="),
  through: { generation: "initial", seq: 12 },
};
export const after = {
  ...derive([note("draft", "Reviewed café 📝", null)]),
  cursor: cursor("cut.b+/="),
  through: { generation: "initial", seq: 13 },
};

export const bootstrap = buildBootstrap(before, before);
export const patch = buildPatch({ before, after });
export const reset = { kind: "reset", reason: "replay_expired" };

export function wideBootstrap() {
  const description = "Notes from a completed review. ".repeat(300);
  const { series: _, ...legacy } = buildBootstrap(
    derive(
      Array.from({ length: 1200 }, (_, i) =>
        note(`note-${i}`, `Review ${i}`, description),
      ),
    ),
    {
      cursor: cursor("wide.cut"),
      through: { generation: "initial", seq: 2400 },
    },
  );
  return legacy;
}

export function event(kind: string, data: unknown, id?: string) {
  return `event: ${kind}\r\n${id === undefined ? "" : `id: ${id}\r\n`}data: ${JSON.stringify(data)}\r\n\r\n`;
}

export function splitResponse(bytes: Uint8Array) {
  let offset = 0;
  const afterFirstUtf8Lead = bytes.findIndex((byte) => byte >= 0xc0) + 1;
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (offset >= bytes.length) controller.close();
        else {
          const end = Math.min(
            bytes.length,
            offset + (offset < 230 ? 1 : 8192),
            offset < afterFirstUtf8Lead ? afterFirstUtf8Lead : bytes.length,
          );
          controller.enqueue(bytes.subarray(offset, end));
          offset = end;
        }
      },
    }),
    {
      headers: {
        "Content-Type": "text/event-stream",
        "X-Todo-Contract-Major": "1",
      },
    },
  );
}
