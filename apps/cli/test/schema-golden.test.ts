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
// P2 bf9ff7ab added `lookup`, `profile`, `profile list`, `profile delete`, and restored `{ visible_task_count }` on
// `error` details (candidate 15 presentation.ts:196).
// P2 6f5e8cc3 added `batch-edit` and `import` (plus input schemas `batch-edit-input` and `import-item`).
// M9 moved two: `import` prints `snapshot_id` (e44a0b7d), and `graph` prints a second report for a whole Profile,
// `--depth` and `--critical` (ea65c0cb), next to candidate 15's. It added `profile create` (0dd227a3).
// M10 added the `remote` group (77724ca6) and moved no other document.
// They change again only when a printed shape does.
const published: Readonly<Record<string, string>> = {
  add: "ba767f11dd58643ef555ba6a4e2f62b96f397f686be0842716a2acf01d5aaded",
  attach: "c3758fa44c4443d8d591bbb7efbb664b1cb666ff33d1699745130667b828c8f6",
  "attach-many":
    "0e3869c69e8c8e17885305e1e01232b5c80ac1f03cc9a94ee043bac4d6ce72bc",
  "attachment-image":
    "3f436ebd35022194bee17f5f82d2b1222bab3e46b413975a575d09714d1c0fb5",
  "batch-depend":
    "dfe71f8078a2e03b3adec310d148dfbc77286e814136f16617b35191a5fb7dfe",
  "batch-edit":
    "a93acb08068e64867a2cd833a7078fba6a601563394528a21282b210fce99530",
  cancel: "ba767f11dd58643ef555ba6a4e2f62b96f397f686be0842716a2acf01d5aaded",
  catalog: "6b7fcfc0ac4be2620b283bf75c3be38f253b2d2add3b3b45e9638e6bbf307f3b",
  completion:
    "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  config: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  "config get":
    "162aa7826e87ac54a997aa9105fa1d82ae3e6422a41f56d24ab5292bf1866beb",
  "config set":
    "05773c0d85fd5760475695f78c2f820de430c2a7837fd3d4554c353c37b42445",
  "config show":
    "162aa7826e87ac54a997aa9105fa1d82ae3e6422a41f56d24ab5292bf1866beb",
  copy: "af02893e427f0048a160a34e21f8d915fcfd7beacc6417b101c16b926173182d",
  depend: "5f2d6286be9e5716344cb809db67297598e7ea16b6f8a7cd36e0f9b9f130fe33",
  detach: "c3758fa44c4443d8d591bbb7efbb664b1cb666ff33d1699745130667b828c8f6",
  diagnostics:
    "216e7ce36577fdc72b33c495fc9ed6a07a543ccdadc02c1633046dbf7aa46b9d",
  "diagnostics compare":
    "d730d6453c9dd24c7df2e919c53f46b4fcc939d59a3048f5876d6d1866c3ce55",
  "diagnostics export":
    "b1a65695645fbc97ba3eecefddbc84e9b6b893a8c28cb1af7c3e191493ebf8d1",
  "diagnostics import":
    "425b638c64eba4919be4a72d4b45716f9c056b2671d1370c467072e680b3149c",
  "diagnostics rejections":
    "b7e8850b4aa1daf5a3017442c559205e754435a60b5542d33da08dd6e20d14dd",
  "diagnostics runs":
    "3e821f598d2f70e102dba92f56e24ac73543fc2e32a8bbdd2d3772bbc97cd912",
  "diagnostics show":
    "c74064ce727e91703b76e7cde0d8098d2418a771d2b3d89fe8152db68eb3248e",
  done: "ba767f11dd58643ef555ba6a4e2f62b96f397f686be0842716a2acf01d5aaded",
  edit: "ba767f11dd58643ef555ba6a4e2f62b96f397f686be0842716a2acf01d5aaded",
  error: "27443dfc90c16a486c2fd5ddb46cb0746d7aca1d28c859404bb5f93adffd6d64",
  export: "29b2fb1ef2dbe147e4e3476b1a1f7632af5ac3d4ca617ba371dda45c2f5b59e5",
  graph: "0ce582787bf52a1f3c5cd38efe1b079074b2246e9ac09339ab20855367672312",
  help: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  history: "543ad8ce96d0bc9a8eb48e80b1c31ccba69c7db6fe485d6bab2844038d27cf64",
  import: "fc9ae9c7319eb108c6c971d6aacb1cc9879abcea8efb202e118fa8cd3de640b7",
  init: "3e1360a58fa151ae37ca77f7aab8abf45ad12511ce4ea8cdf02428592e6c7f13",
  "label-attachment":
    "c3758fa44c4443d8d591bbb7efbb664b1cb666ff33d1699745130667b828c8f6",
  list: "4d62d8fc75eca99c326f39038f3c9748b230a7fc32cb1e6059112f65ada1a6b0",
  login: "83f5018b1dfeb6003fc1b91a08cd8ffaa402dfd986245074cf6b521fa5f83031",
  logout: "3e1360a58fa151ae37ca77f7aab8abf45ad12511ce4ea8cdf02428592e6c7f13",
  lookup: "9c23a51e75affaf7dad34e9323240168bf1b6f76ff3d7a15cd2ee14060368168",
  man: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  move: "af02893e427f0048a160a34e21f8d915fcfd7beacc6417b101c16b926173182d",
  parse: "0af47c74c8d59671adb2a8813daced7c8984c3d95a6fb144698d5f2a3d98d8f6",
  profile: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  "profile create":
    "556c21bec8ea871013b827f8e22fd02f32a5e21e97ec1f0a4eb151fa768cd0de",
  "profile delete":
    "773fca19d4f4f71a478d59cf22d3fdb8070f7cb9af0cf49153ec8868a5ff648a",
  "profile list":
    "891944503f8746cf901a3779717e3bb02c7b65699b864b803ee78ef30c9c7985",
  "profile use":
    "e609d7bc85b82adc95c85c73beff2c43e1bc2c7a97b5dbf63822727b37b46cb3",
  profiler: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  "profiler compare":
    "d730d6453c9dd24c7df2e919c53f46b4fcc939d59a3048f5876d6d1866c3ce55",
  "profiler export":
    "b1a65695645fbc97ba3eecefddbc84e9b6b893a8c28cb1af7c3e191493ebf8d1",
  "profiler ingest":
    "425b638c64eba4919be4a72d4b45716f9c056b2671d1370c467072e680b3149c",
  "profiler runs":
    "3e821f598d2f70e102dba92f56e24ac73543fc2e32a8bbdd2d3772bbc97cd912",
  "profiler show":
    "c74064ce727e91703b76e7cde0d8098d2418a771d2b3d89fe8152db68eb3248e",
  remote: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  "remote add":
    "ca6073245805f6dcb43a5e3f0489da4756edbca223f504c43611ea52f54ab319",
  "remote list":
    "7f95a802024543a670a038e55d2bfbfa6c0681960e35d13d228fc3dad78af2ee",
  "remote remove":
    "1d2ea143f9e7121cc45dc4e0b54e205bf048deacea07f7ee3d57a71832106b3b",
  "remote route":
    "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  "remote route add":
    "ca6073245805f6dcb43a5e3f0489da4756edbca223f504c43611ea52f54ab319",
  "remote route remove":
    "ca6073245805f6dcb43a5e3f0489da4756edbca223f504c43611ea52f54ab319",
  "remote route reorder":
    "ca6073245805f6dcb43a5e3f0489da4756edbca223f504c43611ea52f54ab319",
  "remote status":
    "24a155597b1ca3b1eff3f95dc7f6294951243cf97a5f7fd6acaacdee40a50496",
  "remote token":
    "ca6073245805f6dcb43a5e3f0489da4756edbca223f504c43611ea52f54ab319",
  "remote use":
    "103f99fe81fc9ffd989f5fede77c4e7be3fe907e185dd1bba8bd99f9ce79e151",
  reopen: "ba767f11dd58643ef555ba6a4e2f62b96f397f686be0842716a2acf01d5aaded",
  "reset-passphrase":
    "35dc9df935935d2999dff54ad115067bbde1aa63cff3af5e54b3b2b3ab141c64",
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
  skip: "ba767f11dd58643ef555ba6a4e2f62b96f397f686be0842716a2acf01d5aaded",
  snapshot: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  "snapshot create":
    "74bb56e2b3b423a6b2d11dd19ecb6c2a3d2e7b0cefbc2a45a551ee4757523867",
  "snapshot list":
    "cfab5f0168d922f6ad8bfae8ce2b37242814f515db0cb9366135d7a0de5657c9",
  "snapshot prune":
    "deeecf8d992891912a78dcab2dc5f7e27c3336930eb5974065235d3e091068c3",
  "snapshot restore":
    "04acde61a47078cd5cef7eb12dbefa328af3811de0d2c5cb4237ae8f957a0bc2",
  "snapshot show":
    "74bb56e2b3b423a6b2d11dd19ecb6c2a3d2e7b0cefbc2a45a551ee4757523867",
  sync: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  "sync obsidian":
    "8a99fbd2cddb545a915d0eaf1edf18007f1ec2144df7cedccac0d2b0055254c1",
  token: "343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba",
  "token issue":
    "e6d1e3bc17d4ab324636c32cd2e78bf2ab30f48083f7c8277f73669b8cc476e3",
  "token list":
    "4777a832b4592af6dc6d38a4d1aa60acebeeda09d3c467e470ffe3bdac3de669",
  "token revoke":
    "fcbe4ae3b7ae3e0e6de1cb919a6a4d21887ee83474bc3bf00d0944c6d2a135dc",
  top: "216e7ce36577fdc72b33c495fc9ed6a07a543ccdadc02c1633046dbf7aa46b9d",
  undepend: "5f2d6286be9e5716344cb809db67297598e7ea16b6f8a7cd36e0f9b9f130fe33",
  "upload-attachment":
    "0474657a53b5557b67b007cccc29c46b28f10dc8ee3f677250e7b7e6ff395755",
  whoami: "83f5018b1dfeb6003fc1b91a08cd8ffaa402dfd986245074cf6b521fa5f83031",
};

const publishedInputs: Readonly<Record<string, string>> = {
  "add-input":
    "e6bfe8de6f2890a673d9d0d5e2c2216543e0399ce1c6b83a7753afdb70b13949",
  "attach-many-input":
    "618cb7ae96b94d2e561725e74e5f5b636230ccad9a4e8a9e3a194f4aa6156abc",
  "batch-depend-input":
    "ce0cda354c044e70431123c156c12ba34bd0dbd05453b2df2ca3fa8a4043ab9f",
  "batch-edit-input":
    "649fdc341761865f6d8259816f7c7a89822bb3ea215330cd50fe3aed86ac3225",
  "depend-input":
    "cb35a3b431af55e1e72c8cdf51d381a970cf05a003b8700c7e2d9361617f3b51",
  "import-item":
    "570f745a48e37ea4f529fb011be9bc8c175024b5054f51a2ff13e9de36b5a08c",
  "list-input":
    "a9b1345f0f59d4c9aec56643824df4fea29c5b5de6445e3f22792ab1036a4b66",
  "parse-input":
    "a928fe9ec8da2b571e7cc8ad8b4efd00ab0ad00a581a554c4b8fd95fb813d7ef",
  "profiler-ingest-input":
    "50cff76be9eb31c109a55c93ac801238b153ca3828b8efaf8919127a45605a6f",
  "rm-input":
    "e54a244491a92b8a2c47f9eaccb90e18227b163c4fe4b89c52a44291f52fc043",
  "skip-input":
    "f1a611e25446d600d9d4e9040418e43bae160cc0fee46c110f2b00d8730594a2",
  "token-issue-input":
    "ad8bd3f15a7f4045ae005348d06ea4fbe036426a33b6268322cde9d6b205a0db",
  "undepend-input":
    "cb35a3b431af55e1e72c8cdf51d381a970cf05a003b8700c7e2d9361617f3b51",
  "upload-attachment-input":
    "b73cdcf5c215cf91a9bc234e66807e05ca11f5e6336a5357b5681502885087cf",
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

it("lists exactly the inputs whose documents are pinned", () => {
  const listed = schemaOutput("", true) as { inputs: string[] };
  expect([...listed.inputs].sort()).toEqual(
    Object.keys(publishedInputs).sort(),
  );
});

it.each(Object.entries(published))(
  "publishes the same JSON Schema for todo schema %s",
  (name, expected) => {
    expect(hash(name)).toBe(expected);
  },
);

it.each(Object.entries(publishedInputs))(
  "publishes the same JSON Schema for todo schema %s",
  (name, expected) => {
    expect(hash(name)).toBe(expected);
  },
);
