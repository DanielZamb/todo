// Generated with the step list of http-m65-delete-cut. The plan table of its steps: each step planned exactly.
import { type M63Plan, pinned, plan, without } from "./oracle-m63-plan.ts";

export const m65CutPlans: readonly M63Plan[] = [
  without(
    pinned(
      plan(
        "dc-create-b0",
        "request",
        "POST",
        ["profiles", "m63-b", "tasks"],
        "owner",
      ),
      { json: { title: "m65-0" } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dc-create-b1",
        "request",
        "POST",
        ["profiles", "m63-b", "tasks"],
        "owner",
      ),
      { json: { title: "m65-1" } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dc-delete-b1",
        "request",
        "DELETE",
        ["profiles", "m63-b", "tasks", null],
        "owner",
      ),
      { query: { from_version: "1" } },
    ),
    ["json", "body"],
  ),
  plan("dc-window", "auth-window"),
  pinned(
    plan(
      "dc-open-other",
      "open",
      undefined,
      ["profiles", "m63-b", "events"],
      "other",
    ),
    { stream: "other", timeoutMs: 12000 },
  ),
  pinned(plan("dc-ready-other", "read"), { stream: "other" }),
  pinned(
    plan(
      "dc-open-owner",
      "open",
      undefined,
      ["profiles", "m63-b", "events"],
      "owner",
    ),
    { stream: "owner", timeoutMs: 12000 },
  ),
  pinned(plan("dc-ready-owner", "read"), { stream: "owner" }),
  pinned(plan("dc-back-other-1", "read"), { stream: "other" }),
  pinned(plan("dc-back-other-2", "read"), { stream: "other" }),
  pinned(plan("dc-back-other-3", "read"), { stream: "other" }),
  pinned(plan("dc-back-other-4", "read"), { stream: "other" }),
  pinned(plan("dc-back-owner-1", "read"), { stream: "owner" }),
  pinned(plan("dc-back-owner-2", "read"), { stream: "owner" }),
  pinned(plan("dc-back-owner-3", "read"), { stream: "owner" }),
  pinned(plan("dc-back-owner-4", "read"), { stream: "owner" }),
  without(
    pinned(
      plan("dc-apply", "request", "DELETE", ["profiles", "m63-b"], "owner"),
      { json: { with_tasks: true, dry_run: false } },
    ),
    ["body"],
  ),
  pinned(plan("dc-after-other-1", "read"), { stream: "other" }),
  pinned(plan("dc-after-other-2", "read"), { stream: "other" }),
  pinned(plan("dc-after-owner-1", "read"), { stream: "owner" }),
  pinned(plan("dc-after-owner-2", "read"), { stream: "owner" }),
  pinned(plan("dc-after-owner-3", "read"), { stream: "owner" }),
  pinned(plan("dc-after-owner-4", "read"), { stream: "owner" }),
  without(
    plan(
      "dc-read-revoked",
      "request",
      "GET",
      ["profiles", "m63-b", "tasks"],
      "other",
    ),
    ["json", "body"],
  ),
  pinned(plan("dc-rows", "auth-rejections"), { profile: "m63-b" }),
];
