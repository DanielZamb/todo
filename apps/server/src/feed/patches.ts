import type { Patch, ResetReason, ViewClock } from "@todo/contract";
import type { ProfileId } from "@todo/domain";
import type { FeedDelivery, FeedWake } from "@todo/store";
import {
  advanceProfile,
  buildBootstrap,
  buildRollover,
  deriveProfile,
} from "@todo/sync";
import type { HttpSpans } from "../http/tracing.ts";
import {
  inspect,
  type Publications,
  type Subscription,
  untilNews,
} from "./connection.ts";
import type { CoveredCut, ReplayCoverage } from "./coverage.ts";
import type { createCursorCodec } from "./cursor.ts";
import type { StreamDeliveryHandle } from "./delivery.ts";
import { patchFrame, resumeComment } from "./wire.ts";

const viewSchema = 2;

export type PatchFeed = {
  readonly codec: ReturnType<typeof createCursorCodec>;
  readonly coverage: ReplayCoverage;
  readonly clock: () => ViewClock;
  readonly observe: HttpSpans["observe"];
};

/** The day or the time zone a view was shown for is no longer the current one. */
const turned = (shown: ViewClock, now: ViewClock) =>
  now.day !== shown.day || now.time_zone !== shown.time_zone;

export async function* patchPublications(
  subscription: Subscription,
  wake: FeedWake,
  { codec, coverage, clock, observe }: PatchFeed,
  profile: ProfileId,
  last: string | undefined,
  delivery?: StreamDeliveryHandle,
): Publications {
  const { feed, grant, signal } = subscription;
  const scope = `profile:${profile}`;
  const cursor = (
    generation: number,
    position: number,
    { day, time_zone }: ViewClock,
  ) =>
    codec.issue({
      generation: String(generation),
      position,
      view_schema: viewSchema,
      scope,
      day,
      time_zone,
    });
  const reset = (fence: FeedDelivery<unknown>, reason: ResetReason) => ({
    fence,
    bytes: patchFrame(
      { event: "reset", data: { kind: "reset", reason } },
      observe,
    ),
  });
  const publish = (
    fence: FeedDelivery<unknown>,
    patch: Patch,
    state: CoveredCut,
    prior: CoveredCut,
    handedOff?: (bytes: number) => void,
  ) => ({
    fence,
    bytes: patchFrame(
      { event: "patch", id: patch.cursor, data: patch },
      observe,
    ),
    ...(handedOff ? { handedOff } : {}),
    sent: coverage.retain(state, prior),
  });

  let state: CoveredCut | undefined;
  while (!state && !signal.aborted) {
    if (last === undefined) {
      const fence = feed.cut(grant);
      if (fence.kind === "auth_refused") return fence;
      const selected = inspect(fence);
      if (selected.kind === "auth_refused") return selected;
      if (selected.kind === "stale") continue;
      const cut = selected.value;
      if (cut.kind !== "cut") {
        if (yield reset(fence, "scope_changed")) return;
        continue;
      }
      const { generation, through } = cut.position;
      const view_clock = clock();
      const id = cursor(generation, through.seq, view_clock);
      const next = {
        generation,
        through,
        view_clock,
        cursor: id,
        facts: cut.facts,
      };
      const data = buildBootstrap(
        deriveProfile({ ...cut.facts, view_clock }),
        next,
      );
      const bytes = patchFrame({ event: "bootstrap", id, data }, observe);
      if (yield { fence, bytes, sent: coverage.retain(next) }) state = next;
    } else {
      const fence = feed.position(grant);
      if (fence.kind === "auth_refused") return fence;
      const selected = inspect(fence);
      if (selected.kind === "auth_refused") return selected;
      if (selected.kind === "stale") continue;
      const current = selected.value;
      if (current.scope !== "present") {
        if (yield reset(fence, "scope_changed")) return;
        continue;
      }
      let prior: CoveredCut | undefined;
      const decision = codec.decide(last, {
        kind: "authorized",
        scope,
        generation: String(current.position.generation),
        view_schema: viewSchema,
        covers: () => {
          prior = coverage.get(profile, last);
          return prior !== undefined;
        },
      });
      if (!decision) return;
      if (decision.kind === "reset") {
        if (yield reset(fence, decision.reason)) return;
        continue;
      }
      if (!(yield { fence, bytes: resumeComment() })) continue;
      state = prior;
    }
  }
  if (!state) return;

  let after = state.through.seq;
  scan: while (!signal.aborted) {
    const revision = wake.version;
    const fence = feed.batch(grant, {
      after,
      publicGeneration: state.through.generation,
    });
    if (fence.kind === "auth_refused") return fence;
    const selected = inspect(fence);
    if (selected.kind === "auth_refused") return selected;
    if (selected.kind === "stale") continue;
    const page = selected.value;
    if (
      page.kind !== "batch" ||
      page.position.generation !== state.generation ||
      page.crossedGeneration
    ) {
      const reason =
        page.kind === "scope_gone" ||
        page.kind === "profile_absent" ||
        (page.kind === "reload" && page.scope === "deleted")
          ? "scope_changed"
          : "generation_changed";
      if (yield reset(fence, reason)) return;
      continue;
    }

    const view_clock = clock();
    if (turned(state.view_clock, view_clock)) {
      const id = cursor(state.generation, state.through.seq, view_clock);
      const next: CoveredCut = { ...state, cursor: id, view_clock };
      const patch = buildRollover({
        cut: { ...state.facts, view_clock: state.view_clock },
        position: state,
        cursor: id,
        view_clock,
      });
      if (!(yield publish(fence, patch, next, state))) continue;
      state = next;
    }

    for (const entry of page.entries) {
      const through = page.transferCuts?.get(entry.seq) ?? entry.seq;
      if (through > page.position.through.seq)
        throw new Error("Patch event exceeds the committed cut");
      const id = cursor(state.generation, through, view_clock);
      const step = advanceProfile({
        cut: { ...state.facts, view_clock },
        position: state,
        entry,
        generation: page.position.through.generation,
        cursor: id,
        cutSequence: through,
      });
      if (step.kind === "skipped") continue;
      if (step.kind !== "patch") {
        if (
          yield reset(
            fence,
            step.kind === "scope_gone" ? "scope_changed" : "generation_changed",
          )
        )
          return;
        continue scan;
      }
      const next: CoveredCut = {
        generation: state.generation,
        cursor: id,
        through: step.patch.through,
        facts: step.facts,
        view_clock,
      };
      const tracked = delivery?.track(
        page.position.through.generation,
        entry.seq,
      );
      if (!(yield publish(fence, step.patch, next, state, tracked?.onEnqueue)))
        continue scan;
      after = entry.seq;
      state = next;
    }
    after = page.scannedThrough;
    if (after < page.position.legacy.seq) continue;
    const { through, view_clock: shown } = state;
    await untilNews(
      subscription,
      wake,
      revision,
      { after, publicGeneration: through.generation },
      () => turned(shown, clock()),
    );
  }
}
