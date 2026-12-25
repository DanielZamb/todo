import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { work } from "../../../packages/client-core/test/sync-fixture.ts";
import { channels } from "../desktop/bridge.ts";
import {
  createFileDesktopStateStore,
  cursorStateFromSnapshot,
} from "../desktop/desktop-state.ts";
import { remoteHostFile } from "../desktop/remote-hosts.ts";
import { createDesktopSession } from "../src/session/session.ts";
import { at, setup, source } from "./auth-session-cases.ts";
import { appWindow, hostsOver, scratch } from "./remote-window.ts";

/** The session of one window whose main process says which way the credential went. */
function watched() {
  const fixture = setup("tok_scratch-model-credential");
  const { credential } = fixture.bridge;
  const calls: string[] = [];
  const clear = credential.clear.bind(credential);
  credential.clear = () => {
    calls.push("clear");
    return clear();
  };
  credential.reject = () => {
    calls.push("reject");
    return clear();
  };
  return { ...fixture, calls, session: createDesktopSession(fixture.bridge) };
}

describe("a credential that the host refuses", () => {
  it("is removed without the drafts, and a sign-out removes both", async () => {
    const path = join(scratch(), "state.json");
    const stateStore = createFileDesktopStateStore(path);
    const { hosts } = hostsOver(
      remoteHostFile(join(scratch(), "remotes.json")),
    );
    const { saved, call } = appWindow(hosts, { native: { stateStore } });
    const { session, bridge } = watched();
    await session.restore();
    session.choose(work.id, source);
    const view = await at(session, "A-work");
    if (view.kind !== "profile") throw new Error();
    session.close();
    expect(bridge.credential.reject).toBeDefined();
    const draft = {
      taskId: "task-1",
      title: "Call the bank",
      updatedAt: "2026-12-24T10:00:00.000Z",
    };
    const fill = async () => {
      await call(channels.storeCredential, "ses_owner");
      stateStore.setProfileCursorState(
        "work",
        cursorStateFromSnapshot(view.snapshot),
      );
      stateStore.setQuickAddDraft("work", "Buy milk");
      stateStore.setEditorDraft("work", draft);
      stateStore.setProfileCursorState(
        "home",
        cursorStateFromSnapshot(view.snapshot),
      );
    };

    await fill();
    await call(channels.rejectCredential);
    expect(saved.size).toBe(0);
    // Read again from the file: what stays must also be there after a restart.
    expect(createFileDesktopStateStore(path).readState()).toEqual({
      version: 1,
      lastProfileId: "work",
      profiles: {
        work: { quickAddDraft: "Buy milk", editorDrafts: { "task-1": draft } },
      },
    });

    await fill();
    await call(channels.clearCredential);
    expect(saved.size).toBe(0);
    expect(createFileDesktopStateStore(path).readState()).toEqual({
      version: 1,
      profiles: {},
    });
  });

  it("takes that way from the sign-in at launch and from a request, and a sign-out does not", async () => {
    const launch = watched();
    launch.setDirectory("rejected");
    await launch.session.restore();
    expect(launch.session.getView()).toMatchObject({
      kind: "signedOut",
      error: expect.stringContaining("rejected"),
    });
    expect(launch.calls).toEqual(["reject"]);

    const leaving = watched();
    await leaving.session.restore();
    await leaving.session.signOut(source);
    expect(leaving.session.getView()).toEqual({ kind: "signedOut" });
    expect(leaving.calls).toEqual(["clear"]);
  });
});
