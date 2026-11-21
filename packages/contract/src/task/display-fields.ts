import type { Task } from "@todo/domain";

type DisplayValues = {
  text: string;
  time: NonNullable<Task["due_at"]>;
  occurrence: NonNullable<Task["occurrence"]>;
  priority: Task["priority"];
  project: NonNullable<Task["project_id"]>;
  tags: Task["tags"];
  number: number;
  minutes: number;
  attachments: NonNullable<Task["attachments"]>;
};

type DisplayGroup = "Lead" | "When" | "Details" | "Effort" | "Attachments";

export type TaskDisplayField = {
  [Kind in keyof DisplayValues]: {
    readonly key: {
      [Key in keyof Task]-?: NonNullable<Task[Key]> extends DisplayValues[Kind]
        ? Key
        : never;
    }[keyof Task];
    readonly kind: Kind;
    readonly label: string;
    readonly group: DisplayGroup;
    readonly order: number;
    readonly reveal: Kind extends "text" | "attachments" ? boolean : false;
  };
}[keyof DisplayValues];

export const taskDisplayFields = [
  {
    key: "title",
    kind: "text",
    label: "Title",
    group: "Lead",
    order: 10,
    reveal: false,
  },
  {
    key: "description",
    kind: "text",
    label: "Description",
    group: "Lead",
    order: 20,
    reveal: false,
  },
  {
    key: "due_at",
    kind: "time",
    label: "Due",
    group: "When",
    order: 30,
    reveal: false,
  },
  {
    key: "scheduled_at",
    kind: "time",
    label: "Scheduled",
    group: "When",
    order: 40,
    reveal: false,
  },
  {
    key: "occurrence",
    kind: "occurrence",
    label: "Recurrence",
    group: "When",
    order: 50,
    reveal: false,
  },
  {
    key: "priority",
    kind: "priority",
    label: "Priority",
    group: "Details",
    order: 60,
    reveal: false,
  },
  {
    key: "project_id",
    kind: "project",
    label: "Project",
    group: "Details",
    order: 70,
    reveal: false,
  },
  {
    key: "tags",
    kind: "tags",
    label: "Tags",
    group: "Details",
    order: 80,
    reveal: false,
  },
  {
    key: "external_id",
    kind: "text",
    label: "External id",
    group: "Details",
    order: 90,
    reveal: true,
  },
  {
    key: "energy",
    kind: "number",
    label: "Energy",
    group: "Effort",
    order: 100,
    reveal: false,
  },
  {
    key: "estimate_min",
    kind: "minutes",
    label: "Estimate",
    group: "Effort",
    order: 110,
    reveal: false,
  },
  {
    key: "attachments",
    kind: "attachments",
    label: "Attachments",
    group: "Attachments",
    order: 120,
    reveal: true,
  },
] as const satisfies readonly TaskDisplayField[];
