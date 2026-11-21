import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createLocalClient } from "@todo/client-core";
import { unixExchange } from "../desktop/unix-exchange.ts";
import { object } from "./auth-window.ts";

const home = process.env.HOME;
assert.ok(home);
const local = createLocalClient({
  databasePath: join(home, "t.db"),
  platform: "macos",
  exchange: unixExchange,
});
const passphrase = crypto.randomUUID();
const { client, endpoint } = await local.connect();
try {
  await local.initialize({ profile: "Search work", passphrase });
  await local.initialize({ profile: "Search other" });
  const signed = await client
    .setScope({ credential: null, profile: null })
    .request((api) => api.signIn.signIn({ payload: { passphrase } }));
  const profiles = await client
    .setScope({ credential: signed.credential, profile: null })
    .request((api) => api.reads.profiles({ query: {} }));
  const work = profiles.find(({ name }) => name === "Search work");
  const other = profiles.find(({ name }) => name === "Search other");
  assert.ok(work && other);
  const scope = client.setScope({
    credential: signed.credential,
    profile: work.id,
  });
  const feed = scope.patches({ signal: AbortSignal.timeout(5000) });
  const { value: cut } = await feed.next();
  await feed.return();
  assert.equal(cut?.kind, "bootstrap");
  const today = cut.view_clock.day;
  async function create(profile: string, title: string, fields: object = {}) {
    const response = await fetch(
      `http://127.0.0.1:${endpoint.port}/profiles/${encodeURIComponent(profile)}/tasks`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${signed.credential}`,
          "content-type": "application/json",
        },
        signal: AbortSignal.timeout(5000),
        redirect: "error",
        body: JSON.stringify({ title, ...fields }),
      },
    );
    assert.equal(response.status, 200);
    const { id, version } = object(await response.json());
    assert.equal(typeof id, "string");
    assert.equal(version, 1);
    return id;
  }
  const first = await create(work.id, "😀 Straße first", {
    priority: "P1",
    project_name: "Plan space",
    tag_names: ["ops", "urgent"],
    due_at: { kind: "date", date: today },
  });
  const review = await create(work.id, "Review", {
    priority: "P2",
    description: "Cafe\u0301 notes",
    tag_names: ["ops"],
    due_at: { kind: "date", date: "2000-01-01" },
  });
  const later = await create(work.id, "Straße later", {
    priority: "P4",
    tag_names: ["ops"],
  });
  const otherTask = await create(other.id, "Other scope", {
    project_name: "Private plan",
  });
  const anchor = await create(work.id, "Meter anchor", {
    due_at: { kind: "date", date: today },
  });
  await client
    .setScope({ credential: signed.credential, profile: null })
    .request((api) => api.credentials.signOut());
  await writeFile(
    join(home, "auth-input.json"),
    JSON.stringify({
      passphrase,
      first,
      review,
      later,
      otherTask,
      anchor,
      profile: work.id,
    }),
    { mode: 0o600, flag: "wx" },
  );
  process.stdout.write("Two scratch Profiles and five live Tasks seeded.\n");
} finally {
  client.signOut();
}
