import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createLocalClient } from "@todo/client-core";
import { unixExchange } from "../desktop/unix-exchange.ts";
import { assertServedContract, publishedContract } from "./auth-contract.ts";

const home = process.env.HOME;
assert.ok(home);
const local = createLocalClient({
  databasePath: join(home, "t.db"),
  platform: "macos",
  exchange: unixExchange,
});
const passphrase = crypto.randomUUID();
const expected = await publishedContract();
const { client, endpoint, health } = await local.connect();
try {
  assert.equal(health.contract_major, 1);
  const document = await fetch(
    `http://127.0.0.1:${endpoint.port}/openapi.json`,
    { redirect: "error" },
  );
  assert.equal(document.status, 200);
  const sha256 = createHash("sha256")
    .update(await document.bytes())
    .digest("hex");
  assertServedContract(
    { contract: health.contract, documentSha256: sha256 },
    expected,
  );
  await local.initialize({ profile: "Team 10", passphrase });
  await local.initialize({ profile: "Team 2" });
  const owner = await client
    .setScope({ credential: null, profile: null })
    .request((api) => api.signIn.signIn({ payload: { passphrase } }));
  const authority = client.setScope({
    credential: owner.credential,
    profile: null,
  });
  const list = await authority.request((api) =>
    api.reads.profiles({ query: {} }),
  );
  assert.deepEqual(
    list.map(({ name }) => name),
    ["Team 2", "Team 10"],
  );
  const [two, ten] = list;
  assert.ok(two && ten && two.id !== ten.id);
  const directory = await authority.request((api) =>
    api.reads.profiles({ query: { include_projects: "true" } }),
  );
  assert.deepEqual(
    directory.map(({ name }) => name),
    ["Team 10", "Team 2"],
  );
  const token = await authority.request((api) =>
    api.credentials.issueToken({
      payload: {
        name: "scoped desktop test",
        profile: ten.id,
        scope: "read-only",
      },
    }),
  );
  for (const [profile, title] of [
    [two, "Review Team 2 release"],
    [ten, "Plan Team 10 launch"],
  ] as const) {
    await client
      .setScope({ credential: owner.credential, profile: profile.id })
      .request((api, id) =>
        api.tasks.create({ params: { profile: id }, payload: { title } }),
      );
  }
  await client
    .setScope({ credential: owner.credential, profile: null })
    .request((api) => api.credentials.signOut());
  await writeFile(
    join(home, "auth-input.json"),
    JSON.stringify({ passphrase, token: token.credential }),
    { mode: 0o600, flag: "wx" },
  );
  process.stdout.write(
    JSON.stringify({
      contract: health.contract,
      major: 1,
      operations: expected.operations,
      documentSha256: sha256,
      profiles: list.map(({ id, name }) => ({ id, name })),
    }) + "\n",
  );
} finally {
  client.signOut();
}
