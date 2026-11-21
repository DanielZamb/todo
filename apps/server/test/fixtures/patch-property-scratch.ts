import type { AppendObserver, TaskCommand } from "@todo/store";
import type { Effect } from "effect";
import type { feedHttp } from "./feed-runtime-http.ts";
import { type ScratchFeed, timestamp, work } from "./feed-store.ts";
import type { fullCut } from "./patch-property-client.ts";

export async function appendCommand(
  fixture: ScratchFeed,
  command: TaskCommand,
  options: {
    generation?: number;
    observe?: AppendObserver;
    profile?: typeof work;
    wake?: () => void;
  } = {},
) {
  const { generation = 1, observe, profile = work, wake } = options;
  return fixture.authority.append(
    {
      command,
      credential: fixture.credential,
      generation,
      occurredAt: timestamp(fixture.time()),
      profile,
      ...(observe && { observe }),
    },
    wake,
  );
}

export type FullCut = Awaited<ReturnType<typeof fullCut>>;
export type FixtureHttp = Effect.Success<ReturnType<typeof feedHttp>>;
