import { ClientFailure, createClient } from "../src/index.ts";
import {
  afterDecode,
  heldReply,
  original,
  position,
  reply,
  submit,
  writeTrace,
} from "./intent-fixture.ts";
import { latch } from "./latch.ts";
import {
  delta,
  frame,
  full,
  home,
  newCursor,
  oldCursor,
  openFeed,
  setup,
  snapshotAt,
  work,
} from "./sync-fixture.ts";

const history = {
  kind: "unknown",
  code: "write_outcome_unknown",
  reason:
    "The server may have applied this command. Inspect History before retrying.",
  recovery: { kind: "history", task: "draft" },
};

export type ReconnectCheck = (
  actual: unknown,
  expected: unknown,
  message?: string,
) => void;

const databaseIdentity = "fixture-database";
const credential = "surviving-session";

export const reconnectVariants = [
  "same",
  "same client",
  "different generation",
  "different Profile",
  "different credential",
  "different database",
  "unverified database",
  "neither database verified",
  "sign out",
] as const;

export async function reconnectConfirmed(
  variant: (typeof reconnectVariants)[number],
  check: ReconnectCheck,
) {
  const acknowledged = heldReply();
  const decoded = latch<void>();
  const previous = openFeed(
    frame(full({ generation: "G", seq: 11, tasks: [original] })),
  );
  const sameClient = variant === "same client";
  const profile = variant === "different Profile" ? home : work;
  const generation = variant === "different generation" ? "restored" : "G";
  const replacement = openFeed(
    frame(
      full({
        profile,
        generation,
        seq: 11,
        cursor: newCursor,
        tasks: [],
      }),
    ),
  );
  const nextRequests: string[] = [];
  const {
    client,
    sync: old,
    requests,
  } = setup(
    sameClient
      ? [previous.respond, acknowledged.serve, replacement.respond]
      : [previous.respond, acknowledged.serve],
    variant === "neither database verified" ? {} : { databaseIdentity },
    undefined,
    (sample, trace) => {
      if (sample.stage === "decode" && trace === writeTrace) decoded.resolve();
    },
  );
  const next = sameClient
    ? client
    : createClient({
        baseUrl: "http://replacement.invalid",
        http: async (request) => {
          nextRequests.push(request.method);
          return request.method === "GET" ? replacement.respond() : reply(12);
        },
      });
  try {
    await snapshotAt(old, oldCursor);
    const intent = submit(old, { trace: writeTrace });
    const outcomes: unknown[] = [];
    void intent.result.then((outcome) => outcomes.push(outcome));
    await acknowledged.started;
    acknowledged.release(reply(12));
    await afterDecode(decoded.promise);
    const prior = sameClient
      ? undefined
      : next.setScope({ credential: null, profile: null });
    const opening = next
      .reconnectProfile(
        old,
        {
          credential:
            variant === "different credential" ? "other-session" : credential,
          profile: profile.id,
        },
        variant === "unverified database" ||
          variant === "neither database verified"
          ? {}
          : {
              databaseIdentity:
                variant === "different database"
                  ? "other-db"
                  : databaseIdentity,
            },
      )
      .then(
        (sync) => ({ kind: "opened" as const, sync }),
        () => ({ kind: "cancelled" as const }),
      );
    check(
      prior?.commit(() => {}) ?? false,
      false,
      "Reconnect retires its previous destination scope before awaiting transfer",
    );
    const started = await opening;
    check(
      started.kind,
      "opened",
      "An unopposed Reconnect must open even when it reuses the source client",
    );
    if (started.kind !== "opened") throw new Error("Reconnect did not open.");
    const current = started.sync;
    await snapshotAt(current, newCursor);
    await afterDecode(Promise.resolve());
    check(old.getSnapshot(), null);
    check(previous.cancelled, true);
    if (variant === "same" || sameClient || variant === "sign out") {
      check(current.getSnapshot()?.through, {
        generation: "G",
        seq: 11,
      });
      check(current.getPendingIntents(), [{ id: 1, task: "draft" }]);
      check(outcomes, []);
      if (variant !== "sign out") {
        replacement.send(
          frame(
            delta({
              cursor: "new-port-patch",
              predecessor: newCursor,
              through: position(12),
            }),
          ),
        );
        await snapshotAt(current, "new-port-patch");
        check(await intent.result, {
          kind: "settled",
          operation_position: { generation: "G", seq: 12 },
          trace: writeTrace,
        });
        check(outcomes.length, 1);
      } else {
        next.signOut();
        check(current.getSnapshot(), null);
        check(await intent.result, history);
      }
    } else {
      check(
        current.getPendingIntents(),
        [],
        "Discard the confirmation when identity or generation changes",
      );
      check(await intent.result, history);
    }
    check(current.getPendingIntents(), []);
    check(
      requests.map(([method]) => method),
      sameClient ? ["GET", "PATCH", "GET"] : ["GET", "PATCH"],
    );
    check(
      nextRequests,
      sameClient ? [] : ["GET"],
      "Reconnect must never redispatch the write",
    );
  } finally {
    old.stop();
    next.signOut();
    await old.done;
  }
}

export async function reconnectUnconfirmed(check: ReconnectCheck) {
  const writing = heldReply();
  const previous = openFeed(frame(full({ generation: "G", seq: 11 })));
  const { sync: old, requests } = setup([previous.respond, writing.serve], {
    databaseIdentity,
  });
  const nextFeed = openFeed(
    frame(full({ generation: "G", seq: 11, cursor: newCursor, tasks: [] })),
  );
  const next = createClient({
    baseUrl: "http://replacement.invalid",
    http: async () => nextFeed.respond(),
  });
  try {
    await snapshotAt(old, oldCursor);
    const intent = submit(old);
    const request = await writing.started;
    const oldAtResult = intent.result.then(() => old.getSnapshot()?.cursor);
    const current = await next.reconnectProfile(
      old,
      { credential, profile: work.id },
      { databaseIdentity },
    );
    check(await oldAtResult, oldCursor);
    check(await intent.result, history);
    check(request.signal.aborted, true);
    writing.release(reply(12));
    check((await snapshotAt(current, newCursor)).through, {
      generation: "G",
      seq: 11,
    });
    check(current.getPendingIntents(), []);
    check(
      requests.map(([method]) => method),
      ["GET", "PATCH"],
    );
  } finally {
    old.stop();
    next.signOut();
    await old.done;
  }
}

export const destinationRaces = [
  "target sign-out",
  "target scope change",
  "same-client sign-out",
  "same-client scope change",
] as const;

export async function reconnectDestinationFenced(
  variant: (typeof destinationRaces)[number],
  check: ReconnectCheck,
) {
  const sameClient = variant.startsWith("same-client");
  const acknowledged = heldReply();
  const decoded = latch<void>();
  const before = openFeed(frame(full({ generation: "G", seq: 11 })));
  const after = openFeed(
    frame(full({ generation: "G", seq: 12, cursor: newCursor })),
  );
  const {
    client,
    sync: old,
    requests,
  } = setup(
    sameClient
      ? [before.respond, acknowledged.serve, after.respond]
      : [before.respond, acknowledged.serve],
    { databaseIdentity },
    undefined,
    (sample, trace) => {
      if (sample.stage === "decode" && trace === writeTrace) decoded.resolve();
    },
  );
  const destinationRequests: string[] = [];
  const next = sameClient
    ? client
    : createClient({
        baseUrl: "http://replacement.invalid",
        http: async ({ method }) => {
          destinationRequests.push(method);
          return after.respond();
        },
      });
  try {
    await snapshotAt(old, oldCursor);
    const intent = submit(old, { trace: writeTrace });
    await acknowledged.started;
    acknowledged.release(reply(12));
    await afterDecode(decoded.promise);
    const opening = next.reconnectProfile(
      old,
      { credential, profile: work.id },
      { databaseIdentity },
    );
    const replacement = variant.endsWith("scope change")
      ? next.setScope({ credential: null, profile: null })
      : undefined;
    if (!replacement) next.signOut();
    const result = await opening.then(
      async (sync) => {
        await snapshotAt(sync, newCursor);
        return "published";
      },
      (error: unknown) =>
        error instanceof ClientFailure ? error.code : "unexpected failure",
    );
    const sent = sameClient
      ? requests.slice(2).map(([method]) => method)
      : destinationRequests;
    check(
      {
        result,
        replacementRequests: sent,
        confirmation: await intent.result,
        retainedNewScope: replacement?.commit(() => {}) ?? null,
      },
      {
        result: "cancelled",
        replacementRequests: [],
        confirmation: history,
        retainedNewScope: variant.endsWith("scope change") ? true : null,
      },
      `A superseded Reconnect must stay fenced after ${variant}`,
    );
  } finally {
    client.signOut();
    next.signOut();
    await old.done;
  }
}
