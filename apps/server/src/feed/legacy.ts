import type { FeedWake } from "@todo/store";
import { missingProfile } from "../http/errors.ts";
import {
  inspect,
  type Publications,
  type Subscription,
  untilNews,
} from "./connection.ts";
import type { StreamDeliveryHandle } from "./delivery.ts";
import { changeFrame, failureFrame } from "./wire.ts";

export function legacySequence(value: string | undefined) {
  if (value === undefined) return 0;
  const sequence = Number(value);
  if (/^(0|[1-9][0-9]*)$/u.test(value) && Number.isSafeInteger(sequence))
    return sequence;
}

export async function* legacyPublications(
  subscription: Subscription,
  wake: FeedWake,
  last: number,
  suppliedGeneration: string | undefined,
  delivered?: (eventId: string) => void,
  delivery?: StreamDeliveryHandle,
): Publications {
  const { feed, grant, signal } = subscription;
  let after = last;
  let generation = "initial";
  let ready = false;
  while (!signal.aborted) {
    const fence = feed.position(grant);
    if (fence.kind === "auth_refused") return fence;
    const current = inspect(fence);
    if (current.kind === "auth_refused") return current;
    if (current.kind === "stale") continue;
    const { position } = current.value;
    if (!ready) {
      ready = yield {
        fence,
        bytes: changeFrame({ event: "ready", data: null }),
      };
      if (!ready) continue;
    }
    const publicGeneration = position.through.generation;
    if (
      last > position.legacy.seq ||
      (publicGeneration !== "initial" &&
        suppliedGeneration !== publicGeneration)
    ) {
      const seq = position.legacy.restore_seq;
      const bytes = changeFrame({
        event: "reload",
        data: { generation: publicGeneration, seq },
      });
      if (!(yield { fence, bytes })) continue;
      after = seq;
    }
    generation = publicGeneration;
    break;
  }

  scan: while (!signal.aborted) {
    const revision = wake.version;
    const fence = feed.batch(grant, { after, publicGeneration: generation });
    if (fence.kind === "auth_refused") return fence;
    const selected = inspect(fence);
    if (selected.kind === "auth_refused") return selected;
    if (selected.kind === "stale") continue;
    const page = selected.value;
    if (page.kind === "reload") {
      const seq = page.position.legacy.restore_seq;
      const next = page.position.through.generation;
      const bytes = changeFrame({
        event: "reload",
        data: { generation: next, seq },
      });
      if (yield { fence, bytes }) {
        generation = next;
        after = seq;
      }
      continue;
    }
    const tail = page.kind === "scope_gone" ? page.legacy : page;
    if (tail.kind === "end") {
      // Candidate 15 audits this cut as the credential's own authenticate refusal.
      feed.auditProfileDeletedCut(grant);
      if (yield { fence, bytes: failureFrame(missingProfile()) }) return;
      continue;
    }
    if (tail.kind !== "profile_absent") {
      for (const entry of tail.entries) {
        const tracked = delivery?.track(generation, entry.seq);
        if (
          !(yield {
            fence,
            bytes: changeFrame({
              event: "operation",
              id: String(entry.seq),
              data: entry,
            }),
            ...(tracked ? { handedOff: tracked.onEnqueue } : {}),
            // Diagnostics lists the id of the last event a stream sent.
            sent: () => delivered?.(String(entry.seq)),
          })
        )
          continue scan;
        after = entry.seq;
      }
    }
    after = tail.scannedThrough;
    if (
      tail.kind === "terminal" ||
      (tail.kind === "batch" && after < tail.position.legacy.seq)
    )
      continue;
    await untilNews(subscription, wake, revision, {
      after,
      publicGeneration: generation,
    });
  }
}
