import assert from "node:assert/strict";
import { createSecretKey, randomBytes } from "node:crypto";
import { join } from "node:path";
import { Bootstrap, ReloadEvent, ViewClock } from "@todo/contract";
import { Instant, Profile, TaskId } from "@todo/domain";
import { readPublicPosition, type Store } from "@todo/store";
import { deriveProfile } from "@todo/sync";
import { Schema } from "effect";
import { createCursorCodec } from "../../src/feed/cursor.ts";
import {
  init,
  privateDirectory,
  useRuntime,
} from "./authority-provisioning.ts";
import { controlDatabase } from "./control-database.ts";

export async function generationCases(home: string, passphrase: string) {
  const db = join(privateDirectory(join(home, "g")), "g");
  const codec = createCursorCodec(createSecretKey(randomBytes(32)));
  const time = new Date().toISOString();
  const clock = Schema.decodeUnknownSync(ViewClock)({
    now: time,
    day: time.slice(0, 10),
    time_zone: "Etc/UTC",
  });
  const partition = { scope: "work", view_schema: 1 };
  const cut = (store: Store) =>
    store.readCut((lease) => {
      const [profile] = lease.all("SELECT * FROM profiles WHERE id = 'work'");
      return {
        through: readPublicPosition(lease),
        derived: deriveProfile({
          profile: Schema.decodeUnknownSync(Profile)(profile),
          tasks: [],
          dependencies: [],
          projects: [],
          tags: [],
          series: [],
          view_clock: clock,
        }),
      };
    });
  const bootstrap = ({ marker, value }: ReturnType<typeof cut>) =>
    Schema.decodeUnknownSync(Bootstrap)({
      kind: "bootstrap",
      cursor: codec.issue({
        ...partition,
        generation: String(marker.generation),
        position: marker.seq,
        day: clock.day,
        time_zone: clock.time_zone,
      }),
      through: value.through,
      ...value.derived,
    });
  const reload = (position: ReturnType<typeof readPublicPosition>) =>
    Schema.decodeUnknownSync(ReloadEvent)({
      event: "reload",
      data: JSON.stringify(position),
    }).data;

  const earlier = await useRuntime(db, async ({ provisioning, store }) => {
    assert.deepEqual(await init(provisioning.path, { profile: "work" }), {
      kind: "initialized",
    });
    const current = cut(store);
    const first = bootstrap(current);
    assert.deepEqual(first.through, { generation: "initial", seq: 0 });
    assert.deepEqual(reload(current.value.through), {
      generation: "initial",
      seq: 0,
    });
    return first;
  });
  // Simulate only the private Generation barrier. Store v6 has no Purge command.
  controlDatabase(db, (sqlite) =>
    sqlite.exec("UPDATE store_state SET generation = 2"),
  );
  await useRuntime(db, async ({ store }) => {
    const current = cut(store);
    assert.equal(current.marker.generation, 2);
    assert.deepEqual(bootstrap(current).through, {
      generation: "initial",
      seq: 0,
    });
    assert.deepEqual(
      codec.decide(earlier.cursor, {
        ...partition,
        kind: "authorized",
        generation: String(current.marker.generation),
        covers: () => true,
      }),
      { kind: "reset", reason: "generation_changed" },
    );
  });

  const restored = "3fd7e5e2-3602-4a1b-90c5-ba61ad608161";
  controlDatabase(db, (sqlite) =>
    sqlite.query("UPDATE store_state SET public_generation = ?").run(restored),
  );
  await useRuntime(db, async ({ provisioning, store, authority }) => {
    const current = cut(store);
    assert.equal(current.marker.generation, 2);
    assert.deepEqual(bootstrap(current).through, {
      generation: restored,
      seq: 0,
    });
    assert.deepEqual(reload(current.value.through), {
      generation: restored,
      seq: 0,
    });
    assert.deepEqual(
      await init(provisioning.path, { profile: "work", passphrase }),
      {
        kind: "initialized",
        operation_position: { generation: restored, seq: 1 },
      },
    );
    const session = await authority.signIn(passphrase);
    if (session.kind !== "issued") throw new Error("Expected an Owner Session");
    const token = authority.issueToken(session.issued.credential, {
      name: "generation",
      profile: null,
      scope: "read-write",
    });
    if (token.kind !== "issued") throw new Error("Expected an Access Token");
    assert.deepEqual(token.position, { generation: restored, seq: 3 });
    const fenced = await authority.append(
      {
        credential: token.issued.credential,
        profile: current.value.derived.catalog.profile.id,
        generation: 2,
        occurredAt: Schema.decodeUnknownSync(Instant)(time),
        command: {
          kind: "CreateTask",
          id: TaskId.make("fenced"),
          title: "Committed before Generation changed",
        },
      },
      async () => {
        await Promise.resolve();
        controlDatabase(db, (sqlite) =>
          sqlite.exec("UPDATE store_state SET generation = 3"),
        );
      },
    );
    assert.deepEqual(fenced, {
      kind: "Refused",
      reason: "stale_generation",
      seq: null,
    });
    assert.deepEqual(cut(store).value.through, {
      generation: restored,
      seq: 4,
    });
  });
}
