// Generated with the step list of http-m65-sse-revoke. The plan table of its steps: each step planned exactly.
import { type M63Plan, pinned, plan, without } from "./oracle-m63-plan.ts";

export const m65SseRevokePlans: readonly M63Plan[] = [
  without(
    pinned(
      plan(
        "sr-create-a0",
        "request",
        "POST",
        ["profiles", "m63-a", "tasks"],
        "owner",
      ),
      { json: { title: "m65-sr-0" } },
    ),
    ["body"],
  ),
  plan("sr-window", "auth-window"),
  pinned(
    plan(
      "sr-open-reader",
      "open",
      undefined,
      ["profiles", "m63-a", "events"],
      "reader",
    ),
    { stream: "reader", timeoutMs: 12000 },
  ),
  pinned(plan("sr-ready-reader", "read"), { stream: "reader" }),
  pinned(
    plan(
      "sr-open-owner-a",
      "open",
      undefined,
      ["profiles", "m63-a", "events"],
      "owner",
    ),
    { stream: "owner-a", timeoutMs: 12000 },
  ),
  pinned(plan("sr-ready-owner-a", "read"), { stream: "owner-a" }),
  pinned(plan("sr-back-reader-1", "read"), { stream: "reader" }),
  pinned(plan("sr-back-reader-2", "read"), { stream: "reader" }),
  pinned(plan("sr-back-reader-3", "read"), { stream: "reader" }),
  pinned(plan("sr-back-owner-a-1", "read"), { stream: "owner-a" }),
  pinned(plan("sr-back-owner-a-2", "read"), { stream: "owner-a" }),
  pinned(plan("sr-back-owner-a-3", "read"), { stream: "owner-a" }),
  without(
    pinned(
      plan(
        "sr-fence-1",
        "request",
        "POST",
        ["profiles", "m63-a", "tasks"],
        "owner",
      ),
      { json: { title: "m65-sr-1" } },
    ),
    ["body"],
  ),
  pinned(plan("sr-live-reader", "read"), { stream: "reader" }),
  pinned(plan("sr-live-owner-a", "read"), { stream: "owner-a" }),
  without(
    plan(
      "sr-revoke-reader",
      "request",
      "DELETE",
      ["auth", "tokens", "m63-reader"],
      "owner",
    ),
    ["json", "body"],
  ),
  pinned(plan("sr-after-reader-1", "read"), { stream: "reader" }),
  pinned(plan("sr-after-reader-2", "read"), { stream: "reader" }),
  without(
    pinned(
      plan(
        "sr-fence-2",
        "request",
        "POST",
        ["profiles", "m63-a", "tasks"],
        "owner",
      ),
      { json: { title: "m65-sr-2" } },
    ),
    ["body"],
  ),
  pinned(plan("sr-live-owner-a-2", "read"), { stream: "owner-a" }),
  pinned(
    plan(
      "sr-open-revoked",
      "open",
      undefined,
      ["profiles", "m63-a", "events"],
      "reader",
    ),
    { stream: "refused-revoked", timeoutMs: 12000 },
  ),
  pinned(
    plan("sr-open-none", "open", undefined, ["profiles", "m63-a", "events"]),
    { stream: "refused-none", timeoutMs: 12000 },
  ),
  pinned(
    plan(
      "sr-open-other-profile",
      "open",
      undefined,
      ["profiles", "m63-b", "events"],
      "writer",
    ),
    { stream: "refused-other", timeoutMs: 12000 },
  ),
  pinned(
    plan(
      "sr-open-absent",
      "open",
      undefined,
      ["profiles", "never-present", "events"],
      "owner",
    ),
    { stream: "absent", timeoutMs: 12000 },
  ),
  pinned(plan("sr-ready-absent", "read"), { stream: "absent" }),
  pinned(
    plan(
      "sr-open-bad-client",
      "open",
      undefined,
      ["profiles", "m63-a", "events"],
      "owner",
    ),
    {
      stream: "refused-client",
      timeoutMs: 12000,
      headers: { "x-todo-client": "bogus" },
    },
  ),
  pinned(
    plan(
      "sr-open-wrong-case",
      "open",
      undefined,
      ["profiles", "m63-a", "events"],
      "owner",
    ),
    {
      stream: "refused-case",
      timeoutMs: 12000,
      headers: { "x-todo-client": "Electron" },
    },
  ),
  pinned(
    plan(
      "sr-open-client-electron",
      "open",
      undefined,
      ["profiles", "m63-a", "events"],
      "owner",
    ),
    {
      stream: "client-electron",
      timeoutMs: 12000,
      headers: { "x-todo-client": "electron" },
    },
  ),
  pinned(plan("sr-ready-client-electron", "read"), {
    stream: "client-electron",
  }),
  pinned(
    plan(
      "sr-open-client-swiftui",
      "open",
      undefined,
      ["profiles", "m63-a", "events"],
      "owner",
    ),
    {
      stream: "client-swiftui",
      timeoutMs: 12000,
      headers: { "x-todo-client": "swiftui" },
    },
  ),
  pinned(plan("sr-ready-client-swiftui", "read"), { stream: "client-swiftui" }),
  pinned(
    plan(
      "sr-open-client-cli",
      "open",
      undefined,
      ["profiles", "m63-a", "events"],
      "owner",
    ),
    {
      stream: "client-cli",
      timeoutMs: 12000,
      headers: { "x-todo-client": "cli" },
    },
  ),
  pinned(plan("sr-ready-client-cli", "read"), { stream: "client-cli" }),
  pinned(plan("sr-rows", "auth-rejections"), { profile: "m63-a" }),
];
