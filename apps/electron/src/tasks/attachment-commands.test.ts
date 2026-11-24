import { expect, it } from "@effect/vitest";
import {
  attachManyTasks,
  attachToTask,
  detachFromTask,
  labelTaskAttachment,
  uploadTaskImage,
} from "./attachment-commands.ts";
import type { Task } from "./commands.ts";

function recordApi() {
  const calls: Array<{ readonly op: string; readonly arg: unknown }> = [];
  const api = {
    tasks: {
      attach: (arg: unknown) => {
        calls.push({ op: "attach", arg });
        return { op: "attach", arg } as never;
      },
      detach: (arg: unknown) => {
        calls.push({ op: "detach", arg });
        return { op: "detach", arg } as never;
      },
      labelAttachment: (arg: unknown) => {
        calls.push({ op: "labelAttachment", arg });
        return { op: "labelAttachment", arg } as never;
      },
      uploadAttachment: (arg: unknown) => {
        calls.push({ op: "uploadAttachment", arg });
        return { op: "uploadAttachment", arg } as never;
      },
      attachMany: (arg: unknown) => {
        calls.push({ op: "attachMany", arg });
        return { op: "attachMany", arg } as never;
      },
    },
  };
  return { calls, api };
}

const taskId = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111" as Task["id"];
const profile = "profile-1" as never;
const ver = (n: number) => n as Task["version"];
const attId = (s: string) => s as never;

it("builds attachToTask carrying drawn from_version and omitting undefined optionals", () => {
  const { calls, api } = recordApi();
  attachToTask(taskId, ver(4), {
    kind: "link",
    url: "https://example.com/spec",
  })(api as never, profile);
  attachToTask(
    taskId,
    ver(5),
    { kind: "file", path: "/docs/notes.md" },
    { name: "Notes", label: "Spec" },
  )(api as never, profile);

  expect(calls).toEqual([
    {
      op: "attach",
      arg: {
        params: { profile, task: taskId },
        payload: {
          from_version: 4,
          location: { kind: "link", url: "https://example.com/spec" },
        },
      },
    },
    {
      op: "attach",
      arg: {
        params: { profile, task: taskId },
        payload: {
          from_version: 5,
          location: { kind: "file", path: "/docs/notes.md" },
          name: "Notes",
          label: "Spec",
        },
      },
    },
  ]);
});

it("builds detachFromTask and labelTaskAttachment including null clear labels", () => {
  const { calls, api } = recordApi();
  detachFromTask(taskId, ver(2), attId("att-1"))(api as never, profile);
  labelTaskAttachment(
    taskId,
    ver(3),
    attId("att-2"),
    "Updated",
  )(api as never, profile);
  labelTaskAttachment(
    taskId,
    ver(4),
    attId("att-2"),
    null,
  )(api as never, profile);

  expect(calls).toEqual([
    {
      op: "detach",
      arg: {
        params: { profile, task: taskId },
        payload: { from_version: 2, attachment_id: "att-1" },
      },
    },
    {
      op: "labelAttachment",
      arg: {
        params: { profile, task: taskId },
        payload: { from_version: 3, attachment_id: "att-2", label: "Updated" },
      },
    },
    {
      op: "labelAttachment",
      arg: {
        params: { profile, task: taskId },
        payload: { from_version: 4, attachment_id: "att-2", label: null },
      },
    },
  ]);
});

it("builds uploadTaskImage and attachManyTasks payloads", () => {
  const { calls, api } = recordApi();
  uploadTaskImage(taskId, ver(7), {
    mime_type: "image/png",
    data: "iVBORw0KGgo=",
    name: "shot.png",
  })(api as never, profile);
  attachManyTasks({
    items: [
      {
        task_id: taskId,
        from_version: ver(7),
        attachments: [{ kind: "link", url: "https://example.com" }],
      },
    ],
    dry_run: true,
  })(api as never, profile);

  expect(calls).toEqual([
    {
      op: "uploadAttachment",
      arg: {
        params: { profile, task: taskId },
        payload: {
          from_version: 7,
          mime_type: "image/png",
          data: "iVBORw0KGgo=",
          name: "shot.png",
        },
      },
    },
    {
      op: "attachMany",
      arg: {
        params: { profile },
        payload: {
          items: [
            {
              task_id: taskId,
              from_version: 7,
              attachments: [{ kind: "link", url: "https://example.com" }],
            },
          ],
          dry_run: true,
        },
      },
    },
  ]);
});
