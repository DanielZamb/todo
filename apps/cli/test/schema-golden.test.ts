import { createHash } from "node:crypto";
import { expect, it } from "@effect/vitest";
import { schemaOutput } from "../src/reference.ts";

// P2 56ed3610: `todo schema <command>` publishes the JSON Schema of a command's response. The CLI prints exactly what its
// schemas name (candidate 15's `encodeResponse`), so a published document that moves when the contract gains a field would
// say the CLI prints it. These are the sha256 of every command's document, without `generated_at`, as published on the head
// before the frozen shapes: they must not change when the shapes are frozen, and they change only when a printed shape does.
const published: Readonly<Record<string, string>> = {
  add: "ebba4e5dea0b32f20ff965d9f07fb21bb4397db080ecd62f65ea9738e3811017",
  cancel: "ebba4e5dea0b32f20ff965d9f07fb21bb4397db080ecd62f65ea9738e3811017",
  config: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  "config get":
    "162aa7826e87ac54a997aa9105fa1d82ae3e6422a41f56d24ab5292bf1866beb",
  "config set":
    "05773c0d85fd5760475695f78c2f820de430c2a7837fd3d4554c353c37b42445",
  "config show":
    "162aa7826e87ac54a997aa9105fa1d82ae3e6422a41f56d24ab5292bf1866beb",
  copy: "1cb70da4f9929f4131c0023c3f2c584dd8c897d3ea330fb599e1997575cf1bb8",
  done: "ebba4e5dea0b32f20ff965d9f07fb21bb4397db080ecd62f65ea9738e3811017",
  edit: "ebba4e5dea0b32f20ff965d9f07fb21bb4397db080ecd62f65ea9738e3811017",
  error: "5be11b0ae1f6e5cacd48ce93569d8cd16d5a779aec6d59b7c6c8a589a814e2e1",
  export: "4c46b0023c7899601c4795d8955c8702b30ec6da9bc978ec691293e28545cdde",
  help: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  history: "9fb5420757fa1b505d8b0399b8bf745ab2f52765a78d750a9613efc5a6265aa1",
  init: "3e1360a58fa151ae37ca77f7aab8abf45ad12511ce4ea8cdf02428592e6c7f13",
  list: "69c574e950831a6cc0ecde7a56cd3cd45c6ca68418829bde7cd333a4886b4ebc",
  login: "83f5018b1dfeb6003fc1b91a08cd8ffaa402dfd986245074cf6b521fa5f83031",
  logout: "3e1360a58fa151ae37ca77f7aab8abf45ad12511ce4ea8cdf02428592e6c7f13",
  man: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  move: "1cb70da4f9929f4131c0023c3f2c584dd8c897d3ea330fb599e1997575cf1bb8",
  reopen: "ebba4e5dea0b32f20ff965d9f07fb21bb4397db080ecd62f65ea9738e3811017",
  revert: "ebba4e5dea0b32f20ff965d9f07fb21bb4397db080ecd62f65ea9738e3811017",
  review: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  "review daily":
    "007b36d4330fa19f390d257078f9c305172dcc0850d37c249287bcc7e15a017c",
  "review weekly":
    "007b36d4330fa19f390d257078f9c305172dcc0850d37c249287bcc7e15a017c",
  rm: "d8b15893f702be65660b21e8ff0ba37edea0efc2160c7ab73d42d2dc625885ad",
  schema: "26fb2b156a6d372f36317a9552e7a1992cc5e6a9e737886f63fcd35f2eed258f",
  show: "307b757fcb6423bdfb39e7b3d2cab4a1c5f3c1680f95f6e14b263947e1b0adc2",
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
