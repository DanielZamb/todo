import { expect, it } from "@effect/vitest";
import { ProfileId } from "@todo/domain";
import {
  ClientRegistry,
  clientKind,
  clientLimit,
} from "../src/diagnostics/clients.ts";
import {
  CredentialUse,
  credentialUseLimit,
} from "../src/diagnostics/credential-use.ts";
import { Throughput } from "../src/diagnostics/throughput.ts";

const work = ProfileId.make("work");
const other = ProfileId.make("other");

it("names a client by the kind it sends, and any other kind unknown", () => {
  expect(clientKind("electron")).toBe("electron");
  expect(clientKind("swiftui")).toBe("swiftui");
  expect(clientKind("cli")).toBe("cli");
  expect(clientKind(" Electron ")).toBe("electron");
  expect(clientKind("CLI")).toBe("cli");
  expect(clientKind("browser")).toBe("unknown");
  expect(clientKind("")).toBe("unknown");
  expect(clientKind(null)).toBe("unknown");
  expect(clientKind(undefined)).toBe("unknown");
});

it("lists an open stream with the kind, Profile and time it opened, and drops it when it closes", () => {
  let time = 1_000;
  const registry = new ClientRegistry(() => time);
  const first = registry.connect(work, "electron");
  time = 2_000;
  const second = registry.connect(other, "cli", "41");
  expect(first).toBe(1);
  expect(second).toBe(2);
  expect(registry.list()).toEqual([
    {
      id: 1,
      profile: work,
      kind: "electron",
      connected_since: 1_000,
      last_event_id: null,
    },
    {
      id: 2,
      profile: other,
      kind: "cli",
      connected_since: 2_000,
      last_event_id: "41",
    },
  ]);
  registry.disconnect(first);
  expect(registry.list().map(({ id }) => id)).toEqual([2]);
  registry.disconnect(first);
  registry.disconnect(null);
  expect(registry.list().map(({ id }) => id)).toEqual([2]);
  // An id is never reused.
  expect(registry.connect(work, "unknown")).toBe(3);
});

it("tracks at most 512 streams, and has room again when one closes", () => {
  expect(clientLimit).toBe(512);
  const registry = new ClientRegistry();
  const ids = Array.from({ length: 512 }, () =>
    registry.connect(work, "unknown"),
  );
  expect(ids.every((id) => id !== null)).toBe(true);
  expect(registry.connect(work, "unknown")).toBeNull();
  expect(registry.list()).toHaveLength(512);
  registry.disconnect(ids[100] ?? null);
  const again = registry.connect(work, "electron");
  expect(again).toBe(513);
  expect(registry.list()).toHaveLength(512);
});

it("records the last event id a stream delivered, and clears it with the cursors", () => {
  const registry = new ClientRegistry();
  const id = registry.connect(work, "swiftui");
  const patch = registry.connect(work, "electron");
  registry.delivered(id, "7");
  registry.delivered(id, "9");
  registry.delivered(null, "11");
  registry.delivered(999, "12");
  expect(registry.list().map((client) => client.last_event_id)).toEqual([
    "9",
    null,
  ]);
  registry.clearCursors();
  expect(registry.list().map((client) => client.last_event_id)).toEqual([
    null,
    null,
  ]);
  expect(registry.list().map(({ id: own }) => own)).toEqual([id, patch]);
});

it("remembers when each credential last authenticated, keeping the 512 used most recently", () => {
  expect(credentialUseLimit).toBe(512);
  const use = new CredentialUse();
  expect(use.lastUsed("a")).toBeNull();
  use.used("a", 10);
  use.used("a", 20);
  expect(use.lastUsed("a")).toBe(20);
  expect(use.size).toBe(1);
  for (let index = 0; index < 511; index++) use.used(`c${index}`, 100 + index);
  expect(use.size).toBe(512);
  // Using a credential that is already kept does not push another one out.
  use.used("c100", 5000);
  expect(use.size).toBe(512);
  expect(use.lastUsed("a")).toBe(20);
  expect(use.lastUsed("c100")).toBe(5000);
  // `a` was used first and is the oldest; another use of it saves it from eviction.
  use.used("a", 1000);
  use.used("new", 2000);
  expect(use.size).toBe(512);
  expect(use.lastUsed("a")).toBe(1000);
  expect(use.lastUsed("c0")).toBeNull();
  expect(use.lastUsed("c1")).toBe(101);
  expect(use.lastUsed("new")).toBe(2000);
});

it("forgets a credential that is no longer in force, unless the list that said so was cut short", () => {
  const use = new CredentialUse();
  use.used("live", 1);
  use.used("revoked", 2);
  use.reconcile(["live"], false);
  expect(use.lastUsed("revoked")).toBe(2);
  use.reconcile(["live"], true);
  expect(use.lastUsed("live")).toBe(1);
  expect(use.lastUsed("revoked")).toBeNull();
  expect(use.size).toBe(1);
});

it("samples the Operation log once a second, the first sample only setting the start", () => {
  const throughput = new Throughput();
  throughput.sample(10, 1_000);
  expect(throughput.values()).toEqual([]);
  throughput.sample(15, 2_000);
  throughput.sample(15, 3_000);
  throughput.sample(18, 4_500);
  expect(throughput.values()).toEqual([5, 0, 2]);
});

it("never reports a negative rate, nor divides by a gap shorter than a millisecond", () => {
  const throughput = new Throughput();
  throughput.sample(100, 1_000);
  throughput.sample(40, 2_000);
  throughput.sample(41, 2_000);
  expect(throughput.values()).toEqual([0, 1000]);
});

it("keeps the last 60 readings, oldest first, and a clear starts over", () => {
  const throughput = new Throughput();
  for (let index = 0; index <= 70; index++)
    throughput.sample(index * 2, 1_000 + index * 1_000);
  const values = throughput.values();
  expect(values).toHaveLength(60);
  expect(values.every((value) => value === 2)).toBe(true);
  throughput.clear();
  expect(throughput.values()).toEqual([]);
  // After a clear the next sample is a starting point again, with no delta from the old log.
  throughput.sample(5, 100_000);
  expect(throughput.values()).toEqual([]);
  throughput.sample(8, 101_000);
  expect(throughput.values()).toEqual([3]);
});
