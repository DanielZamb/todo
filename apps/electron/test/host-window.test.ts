import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { channels } from "../desktop/bridge.ts";
import {
  forgetHostFolder,
  hostCredentials,
  hostStates,
} from "../desktop/host-storage.ts";
import { credentialWrites, hostWrites } from "../desktop/ipc-remote.ts";
import { remoteHostFile } from "../desktop/remote-hosts.ts";
import { appWindow, hostsOver, scratch, server } from "./remote-window.ts";

async function withDesk(options: Parameters<typeof hostsOver>[1] = {}) {
  const remote = await server(1);
  const made = hostsOver(
    remoteHostFile(join(scratch(), "remotes.json")),
    options,
  );
  made.hosts.change({ kind: "add", name: "desk", routes: remote.routes });
  return { remote, ...made };
}

/** A promise that the test settles. */
function gate() {
  let open = () => {};
  const waiting = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open: () => open(), waiting };
}

/** Notes every change of what a window stores, with the host that got it. */
function recorder(key: () => string | null) {
  const writes: string[] = [];
  const stateStore = new Proxy(
    {},
    {
      get: (_, name) => () => {
        if (!String(name).startsWith("get"))
          writes.push(`${key()} ${String(name)}`);
        return null;
      },
    },
  );
  return { writes, stateStore };
}

/** A value that each channel takes. */
const written: Record<string, unknown> = {
  [channels.storeCredential]: "ses_late",
  [channels.stateSaveSnapshot]: { profileId: "home", snapshot: {} },
  [channels.stateSetQuickAddDraft]: { profileId: "home", draft: "Buy milk" },
  [channels.stateClearProfile]: "home",
  [channels.stateSetLastProfileId]: "home",
  [channels.stateSetEditorDraft]: {
    profileId: "home",
    draft: {
      taskId: "task-1",
      title: "Call the bank",
      updatedAt: "2026-12-25T10:00:00.000Z",
    },
  },
  [channels.stateClearEditorDraft]: { profileId: "home", taskId: "task-1" },
};

describe("a window whose host is no longer in use", () => {
  it("stores nothing for the new one, on any channel", async () => {
    const { hosts } = await withDesk();
    const { writes, stateStore } = recorder(hosts.key);
    const { saved, call } = appWindow(hosts, { native: { stateStore } });
    await call(channels.endpoint);
    await call(channels.storeCredential, "ses_local");
    await call(channels.stateSetLastProfileId, "home");
    expect(writes).toEqual(["null setLastProfileId"]);
    await call(channels.remoteChange, { kind: "select", name: "desk" });
    for (const channel of [...credentialWrites, ...hostWrites])
      await call(channel, written[channel]);
    expect([...saved]).toEqual([[null, "ses_local"]]);
    expect(writes).toEqual(["null setLastProfileId"]);

    // The same calls do reach the store of a host that the window is connected to.
    await call(channels.endpoint);
    for (const channel of [...hostWrites].filter(
      (channel) => channel !== channels.stateSaveSnapshot,
    ))
      await call(channel, written[channel]);
    expect(writes.length).toBe(hostWrites.size);
    expect(writes.slice(1).every((write) => write.startsWith("desk "))).toBe(
      true,
    );
  });

  it("gets no endpoint that was found for the old one", async () => {
    const { hosts } = await withDesk();
    const { open, waiting } = gate();
    const { call } = appWindow(hosts, {
      transport: {
        ...hosts.transport,
        discover: async (signal) => {
          const endpoint = hosts.transport.discover(signal);
          await waiting;
          return endpoint;
        },
      },
    });
    const asked = call(channels.endpoint);
    hosts.change({ kind: "select", name: "desk" });
    open();
    await expect(asked).rejects.toThrow("failed");
  });

  it("signs out of a chosen host that does not answer", async () => {
    const { hosts, remote } = await withDesk();
    const { saved, call } = appWindow(hosts);
    saved.set(null, "ses_local").set("desk", "tok_desk");
    await call(channels.endpoint);
    await remote.down(1);
    await call(channels.remoteChange, { kind: "select", name: "desk" });
    // What the session does then: it reads the credential, finds no endpoint, and offers to sign out.
    expect(await call(channels.readCredential)).toBe("tok_desk");
    await expect(call(channels.endpoint)).rejects.toThrow("failed");
    await call(channels.clearCredential);
    expect([...saved]).toEqual([[null, "ses_local"]]);
  });

  it("clears nothing of the host chosen while the passphrase of this computer was reset", async () => {
    const { hosts } = await withDesk();
    const { open, waiting } = gate();
    const { writes, stateStore } = recorder(hosts.key);
    const { saved, sent, call } = appWindow(hosts, {
      native: { stateStore },
      transport: {
        ...hosts.transport,
        resetPassphrase: async (input, signal) => {
          const result = hosts.transport.resetPassphrase(input, signal);
          await waiting;
          return result;
        },
        initialize: async (input, signal) => {
          const result = hosts.transport.initialize(input, signal);
          await waiting;
          return result;
        },
      },
    });
    saved.set(null, "ses_local").set("desk", "tok_desk");
    await call(channels.endpoint);
    const reset = call(channels.resetPassphrase, {
      newPassphrase: "a new long passphrase",
      accountPassword: "stand-in",
    });
    const first = call(channels.initialize, {
      profile: "home",
      passphrase: "a first long passphrase",
    });
    await call(channels.remoteChange, { kind: "select", name: "desk" });
    open();
    expect(await reset).toMatchObject({ ok: true });
    expect(saved.get("desk")).toBe("tok_desk");
    expect(writes).toEqual([]);
    expect(sent).not.toContain(channels.settingsAuthCleared);
    // The window would sign in next, with the passphrase of this computer, on the other host.
    expect(await first).toMatchObject({
      ok: false,
      message: expect.stringContaining("another host"),
    });
  });

  it("offers no file of this computer to another one", async () => {
    const { hosts } = await withDesk();
    let opened = 0;
    const fileChooser = {
      chooseFiles: async () => {
        opened++;
        return ["/tmp/report.pdf"];
      },
    };
    const { call } = appWindow(hosts, { native: { fileChooser } });
    expect(await call(channels.fileChooserChooseFiles)).toEqual([
      "/tmp/report.pdf",
    ]);
    hosts.change({ kind: "select", name: "desk" });
    await expect(call(channels.fileChooserChooseFiles)).rejects.toThrow(
      "failed",
    );
    expect(opened).toBe(1);
  });
});

describe("what is stored for a host", () => {
  it("stays apart from every other host and goes with the host", async () => {
    const userData = scratch();
    let key: string | null = null;
    const hostKey = () => key;
    const credentials = hostCredentials({
      userData,
      local: join(userData, "credential-local"),
      hostKey,
      storage: {
        isEncryptionAvailable: () => true,
        encryptString: (text) => Buffer.from(text).reverse(),
        decryptString: (bytes) => Buffer.from(bytes).reverse().toString(),
      },
    });
    const states = hostStates({ userData, scratch: false, hostKey });
    const remote = await server(1);
    const { hosts } = hostsOver(
      remoteHostFile(join(userData, "remotes.json")),
      {
        forget(name) {
          forgetHostFolder(userData, name);
          states.forget(name);
        },
      },
    );
    const everywhere = [null, "desk", "studio"];
    const stored = () =>
      everywhere.map((host) => {
        key = host;
        return [
          credentials.read(),
          states.current().getProfileState("home")?.quickAddDraft ?? null,
        ];
      });
    for (const name of ["desk", "studio"])
      hosts.change({ kind: "add", name, routes: remote.routes });
    for (const host of everywhere) {
      key = host;
      credentials.store(`tok_${host}`);
      states.current().setQuickAddDraft("home", `Draft of ${host}`);
    }
    const all = everywhere.map((host) => [`tok_${host}`, `Draft of ${host}`]);
    expect(stored()).toEqual(all);

    hosts.change({ kind: "remove", name: "desk" });
    expect(existsSync(join(userData, "remote-desk"))).toBe(false);
    // The name can stand for another computer from now on.
    hosts.change({ kind: "add", name: "Desk", routes: remote.routes });
    expect(stored()).toEqual([all[0], [null, null], all[2]]);
    key = "studio";
    credentials.clear();
    expect(stored()).toEqual([
      all[0],
      [null, null],
      [null, all[2]?.[1] ?? null],
    ]);
    expect(readdirSync(userData)).toContain("credential-local");
  });
});
