import { expect, it } from "@effect/vitest";
import type { ProfileSnapshot } from "@todo/client-core";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskEditor } from "./task-editor.tsx";
import { CompactNav } from "./task-editor-compact.tsx";
import {
  buildAttachmentEditing,
  buildDependencyEditing,
  sectionWriteBlockReason,
} from "./task-editor-sections.tsx";
import { parkedAfterClose } from "./task-editor-state.ts";
import { fixtureTask } from "./task-fixture.ts";

const task = fixtureTask();
const catalog = { projects: [], tags: [], profile: { name: "Work" } } as never;
const relations = { state: "free", dependsOn: [], blocks: [] } as const;
const editorSnapshot = {
  profile_id: "profile-1",
  through: { generation: "G1", seq: 1 },
  tasks: new Map([[task.id, task]]),
  dependencies: new Map(),
  catalog: {
    projects: [],
    tags: [],
    profile: { id: "profile-1", name: "Work" },
  },
} as unknown as ProfileSnapshot;

function render({
  compact = false,
  canWrite = true,
  draft,
  forTask = task,
  snapshot,
}: {
  compact?: boolean;
  canWrite?: boolean;
  forTask?: typeof task;
  draft?: { title: string; priority: "P2"; energy: null };
  snapshot?: ProfileSnapshot;
} = {}) {
  globalThis.matchMedia = ((query: string) => ({
    matches: compact,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;
  return renderToStaticMarkup(
    <TaskEditor
      task={forTask}
      session={{ onThisComputer: () => true } as never}
      bridge={{ copyText: async () => {} } as never}
      pending={false}
      canWrite={canWrite}
      dismiss={() => {}}
      openCreated={() => {}}
      openNeighbour={() => {}}
      relations={relations}
      snapshot={snapshot}
      history={{
        allowed: true,
        entries: undefined,
        context: { task: "task-1", title: (id) => id },
        result: { current: null },
        open: () => {},
        viewOpen: false,
        watch: () => {},
        release: () => {},
      }}
      conflictHost={null}
      onConflictView={() => {}}
      catalog={catalog}
      connection={null}
      initialDraft={
        draft && {
          base: task,
          values: { ...draft, description: task.description },
        }
      }
      back={() => {}}
    />,
  );
}
const at = (html: string, text: string) => {
  const index = html.indexOf(text);
  expect(index, text).toBeGreaterThanOrEqual(0);
  return index;
};

it("leads with the headline and its context, then When, Details, Effort and the footer", () => {
  const html = render();
  expect(html).toContain('data-view="wide"');
  expect(html).not.toContain("What do you want to change?");
  const order = [
    '<section class="task-editor"',
    'class="task-editor-context"',
    '<textarea name="title"',
    '<textarea name="description"',
    'aria-label="When"',
    'aria-label="Details"',
    'aria-label="Effort"',
    'class="task-detail-tabs"',
    'class="task-editor-record"',
    '<footer class="task-editor-foot"',
  ].map((text) => at(html, text));
  expect(order).toEqual([...order].sort((a, b) => a - b));
});

it("keeps the hooks the harness reads and the Title name the Driver finds", () => {
  const html = render();
  expect(html).toContain(
    '<p class="task-version"><span class="sr-only">open · </span>Version 2</p>',
  );
  const version = html.match(/<p class="task-version">(.*?)<\/p>/)?.[1] ?? "";
  expect(version.replace(/<[^>]+>/g, "")).toBe("open · Version 2");
  expect(version.replace(/<span class="sr-only">.*?<\/span>/, "")).toBe(
    "Version 2",
  );
  expect(html).toContain('<form id="task-editor-form" aria-busy="false">');
  expect(html).toContain(
    `<div class="task-editor-record"><span class="task-identity task-id-record"><code>${task.id}</code>`,
  );
  expect(html).toContain(`aria-label="Copy Task id ${task.id}"`);
  expect(html).toMatch(
    /<label class="sr-only" data-slot="field-label" id="([^"]+)" for="[^"]+">Title<\/label><textarea name="title"[^>]*aria-labelledby="\1"/,
  );
  expect(html).toContain(
    '<h2 id="task-editor-title" class="sr-only">Edit task</h2>',
  );
});

it("shows the context, the saved footer and the Version", () => {
  const html = render();
  expect(html).toContain(
    '<span><span class="sr-only">Profile · </span>Work</span>',
  );
  expect(html).toContain("<span>No Project</span>");
  expect(html).toContain(
    '<span class="task-editor-state" data-state="saved" role="status">Saved · Version 2</span>',
  );
  expect(html).not.toContain("Cancel");
  const save = html.match(/<button form="task-editor-form"[^>]*>/)?.[0] ?? "";
  expect(save).toContain('aria-disabled="true"');
  expect(save).not.toContain("data-disabled");
  expect(save).not.toMatch(/\sdisabled=/);
});

it("shows a parked draft as unsaved, with its Priority and a cleared Energy", () => {
  const html = render({
    draft: {
      title: "Prepare launch notes for the pilot group",
      priority: "P2",
      energy: null,
    },
  });
  expect(html).toContain(
    ">Prepare launch notes for the pilot group</textarea>",
  );
  expect(html).toContain(
    '<span class="task-editor-state" data-state="dirty" role="status">Unsaved changes · ⌘S</span>',
  );
  expect(html).toMatch(/data-priority="P2"[^>]*aria-checked="true"/);
  expect(html).toMatch(/data-priority="P1"[^>]*aria-checked="false"/);
  const energy = html.slice(at(html, 'aria-label="Energy"'));
  expect(energy.slice(0, energy.indexOf("</dl>"))).not.toContain(
    'aria-checked="true"',
  );
  const save = html.match(/<button form="task-editor-form"[^>]*>/)?.[0] ?? "";
  expect(save).not.toContain("aria-disabled");
  expect(save).toContain('data-variant="solid"');
  expect(html).not.toMatch(
    /<button class="shell-control" aria-label="Task actions"[^>]*disabled=""/,
  );
});

it("says it is read only offline and locks the fields", () => {
  const html = render({ canWrite: false });
  expect(html).toContain(
    '<span class="task-editor-state" data-state="offline" role="status">Read only while offline</span>',
  );
  expect(html).toMatch(/<button form="task-editor-form"[^>]*data-disabled=""/);
  expect(html).toMatch(/<textarea name="title"[^>]*\breadonly=""/);
  expect(html).toMatch(/<textarea name="description"[^>]*\breadonly=""/);
});

it("asks what to change in Compact, with every field's value and the id still shown", () => {
  const html = render({ compact: true });
  expect(html).toContain('data-view="overview"');
  expect(html).toContain(
    '<h3 class="task-editor-question">What do you want to change?</h3>',
  );
  expect(
    [...html.matchAll(/data-option="([a-z_]+)"/g)].map(([, key]) => key),
  ).toEqual([
    "title",
    "description",
    "when",
    "recurrence",
    "priority",
    "project",
    "tags",
    "energy",
    "estimate",
    "attachments",
    "dependencies",
    "history",
  ]);
  expect(html).toMatch(
    /aria-label="Dates" aria-describedby="([^"]+)"[^>]*>.*?<small id="\1">No dates<\/small>/s,
  );
  expect(html).toMatch(
    /aria-label="Priority" aria-describedby="([^"]+)"[^>]*>.*?<small id="\1">P1<\/small>/s,
  );
  expect(html).toMatch(
    /aria-label="Energy" aria-describedby="([^"]+)"[^>]*>.*?<small id="\1">4<\/small>/s,
  );
  expect(html).toContain(
    `<div class="task-editor-record"><span class="task-identity task-id-record"><code>${task.id}</code>`,
  );
  expect(html).toContain("Saved · Version 2");
  expect(at(html, "What do you want to change?")).toBeLessThan(
    at(html, 'class="task-editor-record"'),
  );
});

it("navigates the fields from a toolbar with All fields first and the current one marked", () => {
  const html = renderToStaticMarkup(
    <CompactNav
      task={task}
      field="priority"
      onField={() => {}}
      onBack={() => {}}
    />,
  );
  expect(html).toContain('role="toolbar"');
  expect(html).toContain('aria-label="Fields"');
  expect(html.indexOf('aria-label="All fields"')).toBeLessThan(
    html.indexOf("Title"),
  );
  expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  expect(html).toMatch(/aria-current="true"[^>]*>(<svg.*?<\/svg>)Priority</s);
});

it("offers the External id row in Compact only when the Task has one", () => {
  const html = render({
    compact: true,
    forTask: fixtureTask({ external_id: "private-fixture-id" }),
  });
  expect(
    [...html.matchAll(/data-option="([a-z_]+)"/g)]
      .map(([, key]) => key)
      .slice(-4),
  ).toEqual(["external_id", "attachments", "dependencies", "history"]);
  expect(html).not.toContain("private-fixture-id");
});

it("shows no draft after Discard drops the parked one", () => {
  const draft = {
    title: "Prepare launch notes for the pilot group",
    priority: "P2" as const,
    energy: null,
  };
  const parked = new Map([
    [
      task.id,
      { base: task, values: { ...draft, description: task.description } },
    ],
  ]);
  const reopened = (map: ReadonlyMap<typeof task.id, never>) =>
    render({ draft: map.get(task.id) ? draft : undefined });
  expect(reopened(parked as never)).toContain("Unsaved changes · ⌘S");

  const discarded = parkedAfterClose(parked, task.id, undefined);
  expect(discarded.has(task.id)).toBe(false);
  const html = reopened(discarded as never);
  expect(html).toContain(
    '<span class="task-editor-state" data-state="saved" role="status">Saved · Version 2</span>',
  );
  expect(html).toContain(">Prepare launch notes</textarea>");
});

it("draws the Task id as candidate 16's record: muted code and an icon-only Copy with its name", () => {
  const html = render();
  const copy =
    html.match(/<button class="task-id-copy"[^>]*>(.*?)<\/button>/s) ?? [];
  expect(copy[0]).toContain(`aria-label="Copy Task id ${task.id}"`);
  expect(copy[0]).toContain('title="Copy Task id"');
  expect(copy[1]?.replace(/<svg.*?<\/svg>/s, "")).toBe("");
});

it("draws the Compact record once, at the end of the overview after every option", () => {
  const html = render({ compact: true });
  expect(html.match(/class="task-editor-record"/g)).toHaveLength(1);
  const record = at(html, 'class="task-editor-record"');
  for (const option of ["title", "energy", "estimate", "attachments"])
    expect(at(html, `data-option="${option}"`)).toBeLessThan(record);
  expect(record).toBeLessThan(at(html, '<footer class="task-editor-foot"'));
});

it("draws Attachments as a tab in Wide and as a Details group, drilled into, in Compact", () => {
  const wide = render();
  expect(wide).toContain('class="task-detail-tabs"');
  expect(wide).not.toContain('data-group="Attachments"');
  expect(wide).not.toContain("Open History</button>");
  const compact = render({ compact: true });
  expect(compact).not.toContain("task-detail-tabs");
  expect(compact).toContain('data-group="Attachments"');
});

it("has no standalone History button: it is a tab in Wide and a row of More about this Task in Compact", () => {
  expect(render()).not.toContain("task-history-trigger");
  const compact = render({ compact: true });
  expect(compact).not.toContain("task-history-trigger");
  expect(compact).toMatch(
    /<button[^>]*data-option="history"[^>]*>[\s\S]*?<span>History<\/span>/,
  );
  expect(compact).toMatch(
    /<button[^>]*data-option="dependencies"[^>]*>[\s\S]*?<span>Dependencies<\/span>/,
  );
});

it("pins the connection notice outside .task-editor-body directly above .task-editor-foot and locks controls when offline", async () => {
  const { TaskEditor } = await import("./task-editor.tsx");
  const { fixtureTask } = await import("./task-fixture.ts");
  const prevMatchMedia = globalThis.matchMedia;
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;
  try {
    const task = fixtureTask({});
    const html = renderToStaticMarkup(
      <TaskEditor
        task={task}
        session={{ submitTaskIntent: () => undefined } as never}
        bridge={{ copyText: async () => {} } as never}
        pending={false}
        canWrite={false}
        dismiss={() => {}}
        openCreated={() => {}}
        openNeighbour={() => {}}
        conflictHost={null}
        onConflictView={() => {}}
        catalog={{ profile: { name: "Work" }, projects: [], tags: [] } as never}
        connection={
          <div className="task-scope-status" role="status">
            <span>Offline (read only)</span>
          </div>
        }
        relations={{ state: "free", dependsOn: [], blocks: [] }}
        history={{
          allowed: true,
          entries: undefined,
          context: { task: task.id, title: (id: string) => id },
          result: { current: null },
          open: () => {},
          viewOpen: false,
          watch: () => {},
          release: () => {},
        }}
        initialDraft={undefined}
        back={() => {}}
      />,
    );
    const bodyIdx = html.indexOf('<div class="task-editor-body">');
    const statusIdx = html.indexOf('<div class="task-scope-status"');
    const footIdx = html.indexOf('<footer class="task-editor-foot"');
    expect(bodyIdx).toBeGreaterThan(-1);
    expect(statusIdx).toBeGreaterThan(bodyIdx);
    const betweenBodyAndStatus = html.slice(bodyIdx, statusIdx);
    expect(betweenBodyAndStatus.match(/<div\b/g)?.length).toBe(
      betweenBodyAndStatus.match(/<\/div>/g)?.length,
    );
    expect(footIdx).toBe(
      html.indexOf('</div><footer class="task-editor-foot"', statusIdx) +
        "</div>".length,
    );
    expect(html).toContain('aria-label="Due date" disabled=""');
    expect(html).toContain('aria-label="Scheduled date" disabled=""');
    expect(html).toContain('aria-label="Estimate (minutes)"');
    expect(html).toContain('disabled=""');
  } finally {
    globalThis.matchMedia = prevMatchMedia;
  }
});

it("routes editorRecurrenceMenu attach/detach cleanly and carries base.version on Stop repeating", async () => {
  const { editorRecurrenceMenu } = await import("./series-controller.ts");
  const { fixtureTask } = await import("./task-fixture.ts");
  const { route } = await import("./task-call-route.ts");
  const baseTask = fixtureTask({ version: 2 as never });
  const liveTask = fixtureTask({ version: 5 as never });
  const submitted: unknown[] = [];

  const detachAction = editorRecurrenceMenu({
    task: liveTask,
    base: baseTask,
    values: baseTask,
    hasSeriesRule: true,
    disabled: false,
    submit: (call) => {
      submitted.push(route(call)[0]);
    },
    onStartDetach: () => {},
    onDetached: () => {},
    onStartAttach: () => {},
  });
  expect(detachAction?.kind).toBe("detach");
  detachAction?.onSelect(new Event("click"));
  expect(submitted[0]).toMatchObject([
    "setRecurrence",
    {
      payload: { from_version: 2, recurrence: null },
    },
  ]);

  const attachAction = editorRecurrenceMenu({
    task: fixtureTask({ status: "snoozed", occurrence: null }),
    values: baseTask,
    hasSeriesRule: false,
    disabled: false,
    submit: () => {},
    onStartDetach: () => {},
    onDetached: () => {},
    onStartAttach: () => {},
  });
  expect(attachAction?.kind).toBe("attach");

  const doneAction = editorRecurrenceMenu({
    task: fixtureTask({ status: "done", occurrence: null }),
    values: baseTask,
    hasSeriesRule: false,
    disabled: false,
    submit: () => {},
    onStartDetach: () => {},
    onDetached: () => {},
    onStartAttach: () => {},
  });
  expect(doneAction).toBeUndefined();
});

it("decouples dirty draft guidance per section from genuine offline read-only state", () => {
  const dirtyAttachmentsHtml = render({
    snapshot: editorSnapshot,
    canWrite: true,
    draft: {
      title: "Unsaved draft title",
      priority: "P2",
      energy: null,
    },
  });
  expect(dirtyAttachmentsHtml).toContain(
    "Save or discard your Task draft before changing Attachments.",
  );
  expect(dirtyAttachmentsHtml).not.toContain("Offline (read only)");
  expect(dirtyAttachmentsHtml).not.toContain(
    "Dependencies are read-only while offline",
  );

  const offlineAttachmentsHtml = render({
    snapshot: editorSnapshot,
    canWrite: false,
  });
  expect(offlineAttachmentsHtml).toContain(
    "Attachments are read-only while offline or writes are unavailable.",
  );
  expect(offlineAttachmentsHtml).not.toContain(
    "Dependencies are read-only while offline",
  );

  const dirtyDeps = buildDependencyEditing({
    snapshot: editorSnapshot,
    session: {} as never,
    task,
    canWrite: true,
    dirty: true,
    hasConflict: false,
    unknown: false,
    busy: false,
    bridge: { copyText: async () => {} } as never,
  });
  expect(dirtyDeps?.canWrite).toBe(false);
  expect(dirtyDeps?.reason).toBe(
    "Save or discard your Task draft before editing Dependencies.",
  );

  const offlineDeps = buildDependencyEditing({
    snapshot: editorSnapshot,
    session: {} as never,
    task,
    canWrite: false,
    dirty: true,
    hasConflict: false,
    unknown: false,
    busy: false,
    bridge: { copyText: async () => {} } as never,
  });
  expect(offlineDeps?.canWrite).toBe(false);
  expect(offlineDeps?.reason).toBe(
    "Dependencies are read-only while offline or writes are unavailable.",
  );

  for (const [label, gate, expected] of [
    [
      "offline",
      {
        canWrite: false,
        dirty: true,
        hasConflict: true,
        unknown: true,
        busy: true,
      },
      {
        dependencies:
          "Dependencies are read-only while offline or writes are unavailable.",
        attachments:
          "Attachments are read-only while offline or writes are unavailable.",
        task: "Offline (read only): reconnect to save Task changes.",
      },
    ],
    [
      "conflict",
      {
        canWrite: true,
        dirty: true,
        hasConflict: true,
        unknown: false,
        busy: false,
      },
      {
        dependencies: "Resolve the Task conflict before editing Dependencies.",
        attachments: "Resolve the Task conflict before changing Attachments.",
        task: "Resolve the Task conflict before saving changes.",
      },
    ],
    [
      "unknown",
      {
        canWrite: true,
        dirty: true,
        hasConflict: false,
        unknown: true,
        busy: false,
      },
      {
        dependencies: "Check History or reload before editing Dependencies.",
        attachments: "Check History or reload before changing Attachments.",
        task: "Check History or reload before saving Task changes.",
      },
    ],
    [
      "dirty",
      {
        canWrite: true,
        dirty: true,
        hasConflict: false,
        unknown: false,
        busy: false,
      },
      {
        dependencies:
          "Save or discard your Task draft before editing Dependencies.",
        attachments:
          "Save or discard your Task draft before changing Attachments.",
        task: "Save or discard your unsaved Task draft first.",
      },
    ],
    [
      "busy",
      {
        canWrite: true,
        dirty: false,
        hasConflict: false,
        unknown: false,
        busy: true,
      },
      {
        dependencies: "A change is still being saved.",
        attachments: "A change is still being saved.",
        task: "A change is still being saved.",
      },
    ],
  ] as const) {
    for (const section of ["dependencies", "attachments", "task"] as const) {
      expect(
        sectionWriteBlockReason(section, gate),
        `${label}:${section}`,
      ).toBe(expected[section]);
    }
  }

  for (const [block, flags, expectedReason] of [
    [
      "offline",
      { canWrite: false, dirty: false, hasConflict: false, unknown: false },
      "Attachments are read-only while offline or writes are unavailable.",
    ],
    [
      "conflict",
      { canWrite: true, dirty: false, hasConflict: true, unknown: false },
      "Resolve the Task conflict before changing Attachments.",
    ],
    [
      "unknown",
      { canWrite: true, dirty: false, hasConflict: false, unknown: true },
      "Check History or reload before changing Attachments.",
    ],
    [
      "draft",
      { canWrite: true, dirty: true, hasConflict: false, unknown: false },
      "Save or discard your Task draft before changing Attachments.",
    ],
  ] as const) {
    const attEdit = buildAttachmentEditing({
      snapshot: editorSnapshot,
      session: { onThisComputer: () => true } as never,
      task,
      ...flags,
      busy: false,
      bridge: { copyText: async () => {} } as never,
    });
    expect(attEdit?.canWrite, block).toBe(false);
    expect(attEdit?.writeBlock, block).toBe(block);
    expect(attEdit?.reason, block).toBe(expectedReason);
  }
});

it("offers the file chooser only when the server can read the files of this computer", () => {
  const fileChooser = { chooseFiles: async () => [] };
  const offered = (here: boolean) =>
    buildAttachmentEditing({
      snapshot: editorSnapshot,
      session: { onThisComputer: () => here } as never,
      task,
      canWrite: true,
      dirty: false,
      hasConflict: false,
      unknown: false,
      busy: false,
      bridge: { copyText: async () => {}, fileChooser } as never,
    })?.fileChooser;
  expect(offered(true)).toBe(fileChooser);
  expect(offered(false)).toBeUndefined();
});
