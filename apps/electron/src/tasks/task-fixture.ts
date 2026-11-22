import { Task } from "@todo/contract";

const instant = Task.fields.created_at.make("2026-11-21T00:00:00Z");

export function fixtureTask(overrides: Partial<Task> = {}): Task {
  return Task.make({
    id: Task.fields.id.make("0f9b6c1e-6b34-4f5e-9d2a-3c1f7a8e5b10"),
    profile_id: Task.fields.profile_id.make("profile-1"),
    version: Task.fields.version.make(2),
    status: "open",
    title: "Prepare launch notes",
    description: "Summarize the three headline changes.",
    project_id: null,
    priority: "P1",
    scheduled_at: null,
    due_at: null,
    energy: 4,
    estimate_min: 90,
    source: "manual",
    tags: [],
    occurrence: null,
    created_at: instant,
    updated_at: instant,
    completed_at: null,
    deleted_at: null,
    ...overrides,
  });
}
