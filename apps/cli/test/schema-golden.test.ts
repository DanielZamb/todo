import { createHash } from "node:crypto";
import { expect, it } from "@effect/vitest";
import { schemaOutput } from "../src/reference.ts";

// P2 56ed3610: `todo schema <command>` publishes the JSON Schema of a command's response. The CLI prints exactly what its
// schemas name (candidate 15's `encodeResponse`), so a published document that moves when the contract gains a field would
// say the CLI prints it. These are the sha256 of every command's document, without `generated_at`. Freezing the shapes
// moved none of them (the first commit of P2 56ed3610 pinned them on the head before it). Twelve then moved on purpose, by
// property order alone: the Task view listed `occurrence` before `recurrence` and `series_id`, where candidate 15's
// TaskViewSchema (presentation.ts:116) has `recurrence`, `series_id`, `occurrence`; a schema encode prints in the schema's
// order, so the order is now candidate 15's. The History snapshot of a Task is the same: its `entity_version` and
// `row_version` follow `profile_id` in candidate 15's `Task` (entities.ts:93), where the rewrite's HistoricalTask put them
// last, so the `history` document moved by property order alone too (equal once the keys and the required lists are
// sorted). Then three moved because a printed shape did: `move` and `copy` print a typed `details` (candidate 15's
// `external_id` conflict, Task lookup and Dependency errors, where they had an open record) and the managed-image counts
// of a previewed Copy, which candidate 15 publishes; `error` publishes `latest` with an optional `attachments` (candidate
// 15's TaskViewSchema, presentation.ts:119, and what a refusal prints) and the `--filter` words an invalid filter reports.
// They change again only when a printed shape does.
const published: Readonly<Record<string, string>> = {
  add: "ba767f11dd58643ef555ba6a4e2f62b96f397f686be0842716a2acf01d5aaded",
  cancel: "ba767f11dd58643ef555ba6a4e2f62b96f397f686be0842716a2acf01d5aaded",
  config: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  "config get":
    "162aa7826e87ac54a997aa9105fa1d82ae3e6422a41f56d24ab5292bf1866beb",
  "config set":
    "05773c0d85fd5760475695f78c2f820de430c2a7837fd3d4554c353c37b42445",
  "config show":
    "162aa7826e87ac54a997aa9105fa1d82ae3e6422a41f56d24ab5292bf1866beb",
  copy: "af02893e427f0048a160a34e21f8d915fcfd7beacc6417b101c16b926173182d",
  done: "ba767f11dd58643ef555ba6a4e2f62b96f397f686be0842716a2acf01d5aaded",
  edit: "ba767f11dd58643ef555ba6a4e2f62b96f397f686be0842716a2acf01d5aaded",
  error: "03e9a6efae1c421d1501dec1a8cf5a9d361df82b30219ab06cb9e2a671698f9a",
  export: "29b2fb1ef2dbe147e4e3476b1a1f7632af5ac3d4ca617ba371dda45c2f5b59e5",
  help: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  history: "543ad8ce96d0bc9a8eb48e80b1c31ccba69c7db6fe485d6bab2844038d27cf64",
  init: "3e1360a58fa151ae37ca77f7aab8abf45ad12511ce4ea8cdf02428592e6c7f13",
  list: "4d62d8fc75eca99c326f39038f3c9748b230a7fc32cb1e6059112f65ada1a6b0",
  login: "83f5018b1dfeb6003fc1b91a08cd8ffaa402dfd986245074cf6b521fa5f83031",
  logout: "3e1360a58fa151ae37ca77f7aab8abf45ad12511ce4ea8cdf02428592e6c7f13",
  man: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  move: "af02893e427f0048a160a34e21f8d915fcfd7beacc6417b101c16b926173182d",
  reopen: "ba767f11dd58643ef555ba6a4e2f62b96f397f686be0842716a2acf01d5aaded",
  revert: "ba767f11dd58643ef555ba6a4e2f62b96f397f686be0842716a2acf01d5aaded",
  review: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  "review daily":
    "2cea5a7ec79263de1f81f398f8c68781f13424433657b49abf0a60bfc7988267",
  "review weekly":
    "2cea5a7ec79263de1f81f398f8c68781f13424433657b49abf0a60bfc7988267",
  rm: "d8b15893f702be65660b21e8ff0ba37edea0efc2160c7ab73d42d2dc625885ad",
  schema: "26fb2b156a6d372f36317a9552e7a1992cc5e6a9e737886f63fcd35f2eed258f",
  server: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  "server install":
    "a8b41b25ab8bc9f27403ddfbba2669c6c6b07cfcfcbc8bd44deeb2a99ad97a10",
  "server repair":
    "a8b41b25ab8bc9f27403ddfbba2669c6c6b07cfcfcbc8bd44deeb2a99ad97a10",
  "server restart":
    "a8b41b25ab8bc9f27403ddfbba2669c6c6b07cfcfcbc8bd44deeb2a99ad97a10",
  "server status":
    "a8b41b25ab8bc9f27403ddfbba2669c6c6b07cfcfcbc8bd44deeb2a99ad97a10",
  "server uninstall":
    "a8b41b25ab8bc9f27403ddfbba2669c6c6b07cfcfcbc8bd44deeb2a99ad97a10",
  "server update":
    "a8b41b25ab8bc9f27403ddfbba2669c6c6b07cfcfcbc8bd44deeb2a99ad97a10",
  show: "05fce447f775e2e3135217180e1a2ee3134c77d4939e1ffcb79cf6abd5877395",
  sync: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  "sync obsidian":
    "8a99fbd2cddb545a915d0eaf1edf18007f1ec2144df7cedccac0d2b0055254c1",
};

const hash = (name: string) => {
  const document = schemaOutput(name, false) as Record<string, unknown>;
  const { generated_at: _stamp, ...rest } = document;
  return createHash("sha256").update(JSON.stringify(rest)).digest("hex");
};

it("lists exactly the commands whose documents are pinned", () => {
  const listed = schemaOutput("", true) as { commands: string[] };
  expect([...listed.commands].sort()).toEqual(Object.keys(published).sort());
});

it.each(Object.entries(published))(
  "publishes the same JSON Schema for todo schema %s",
  (name, expected) => {
    expect(hash(name)).toBe(expected);
  },
);
