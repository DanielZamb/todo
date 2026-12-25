import { expect, it } from "@effect/vitest";
import type { DesktopBridge } from "../desktop/bridge.ts";
import {
  createDraftKeeper,
  type KeptQuickAdd,
} from "../src/session/kept-drafts.ts";
import type { ProfileId } from "../src/session/session-types.ts";

const work = "profile-work" as ProfileId;
const home = "profile-home" as ProfileId;
const line = (title: string) => ({ title, state: "unknown" }) as KeptQuickAdd;

function keeper() {
  let selected: string | null = null;
  let stored: readonly ProfileId[] = [];
  const bridge = {
    state: {
      getDraftSummaries: async () =>
        stored.map((profileId) => ({ profileId, title: "" })),
    },
    remote: { status: async () => ({ selected, remotes: [] }) },
  } as unknown as DesktopBridge;
  return {
    ...createDraftKeeper(bridge),
    select: (name: string | null) => {
      selected = name;
    },
    store: (...profiles: readonly ProfileId[]) => {
      stored = profiles;
    },
  };
}

it("keeps the drafts of two hosts apart, also for a Profile with the same id", () => {
  const drafts = keeper();
  drafts.connected("desk");
  drafts.forWindow.draftsFor(work).quickAdd = line("on desk");
  drafts.connected();
  expect(drafts.forWindow.draftsFor(work).quickAdd).toBeUndefined();
  drafts.forWindow.draftsFor(work).quickAdd = line("here");
  drafts.connected("desk");
  expect(drafts.forWindow.draftsFor(work).quickAdd?.title).toBe("on desk");
  drafts.connected();
  expect(drafts.forWindow.draftsFor(work).quickAdd?.title).toBe("here");
});

it("says that files are on this computer only for its own server", () => {
  const drafts = keeper();
  expect(drafts.forWindow.onThisComputer()).toBe(false);
  drafts.connected();
  expect(drafts.forWindow.onThisComputer()).toBe(true);
  drafts.connected("desk");
  expect(drafts.forWindow.onThisComputer()).toBe(false);
});

it("removes the drafts of the host that somebody signed out of, and no others", () => {
  const drafts = keeper();
  drafts.connected("desk");
  drafts.forWindow.draftsFor(work).quickAdd = line("on desk");
  drafts.connected("laptop");
  drafts.forWindow.draftsFor(work).quickAdd = line("on laptop");
  drafts.signedOut();
  expect(drafts.forWindow.draftsFor(work).quickAdd).toBeUndefined();
  drafts.connected("desk");
  expect(drafts.forWindow.draftsFor(work).quickAdd?.title).toBe("on desk");
});

it("keeps the drafts of a refused credential, and drops those that another window's sign-out removed", async () => {
  const drafts = keeper();
  drafts.connected("desk");
  drafts.forWindow.draftsFor(work).quickAdd = line("work");
  drafts.forWindow.draftsFor(home).quickAdd = line("home");
  drafts.store(work);
  await drafts.credentialGone();
  expect(drafts.forWindow.draftsFor(work).quickAdd?.title).toBe("work");
  expect(drafts.forWindow.draftsFor(home).quickAdd).toBeUndefined();
});

it("does not judge one host by what is stored for the next one", async () => {
  const drafts = keeper();
  drafts.connected("desk");
  drafts.forWindow.draftsFor(work).quickAdd = line("on desk");
  const asked = drafts.credentialGone();
  drafts.connected("laptop");
  await asked;
  drafts.connected("desk");
  expect(drafts.forWindow.draftsFor(work).quickAdd?.title).toBe("on desk");
});

it("learns which host is in use before the window connects to it", async () => {
  const drafts = keeper();
  drafts.connected();
  drafts.forWindow.draftsFor(work).quickAdd = line("here");
  drafts.select("desk");
  drafts.hostChanged();
  // Nobody knows yet whose drafts these would be.
  drafts.signedOut();
  await Promise.resolve();
  await Promise.resolve();
  drafts.signedOut();
  drafts.connected();
  expect(drafts.forWindow.draftsFor(work).quickAdd?.title).toBe("here");
});

it("forgets a host that was removed and a Profile that was deleted", () => {
  const drafts = keeper();
  drafts.connected();
  drafts.forWindow.draftsFor(work).quickAdd = line("here");
  drafts.forWindow.draftsFor(home).quickAdd = line("at home");
  drafts.forgetProfile(home);
  drafts.connected("desk");
  drafts.forWindow.draftsFor(work).quickAdd = line("on desk");
  drafts.forWindow.keepDraftsOf(["laptop"]);
  expect(drafts.forWindow.draftsFor(work).quickAdd).toBeUndefined();
  drafts.connected();
  expect(drafts.forWindow.draftsFor(work).quickAdd?.title).toBe("here");
  expect(drafts.forWindow.draftsFor(home).quickAdd).toBeUndefined();
});
