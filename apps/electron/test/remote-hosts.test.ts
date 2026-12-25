import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { ClientFailure } from "@todo/client-core";
import { isPrivate } from "../../../scripts/test-files.ts";
import { channels, type DesktopShellActionResult } from "../desktop/bridge.ts";
import { validateRemoteHostsChange } from "../desktop/ipc-remote.ts";
import { remoteHostFile, shellForHost } from "../desktop/remote-hosts.ts";
import {
  active,
  appWindow,
  hostsOver,
  scratch,
  server,
  windowClient,
} from "./remote-window.ts";

describe("the desktop's remote hosts", () => {
  it("keeps the list in a private file and uses the chosen host after a restart", async () => {
    const { routes } = await server();
    const path = join(scratch(), "remotes.json");
    const { hosts, local, forgotten } = hostsOver(remoteHostFile(path));
    expect(hosts.status()).toEqual({ selected: null, remotes: [] });
    expect(existsSync(path)).toBe(false);

    expect(hosts.change({ kind: "add", name: "Desk", routes })).toMatchObject({
      ok: true,
      status: { selected: null, remotes: [{ name: "Desk" }] },
    });
    expect(isPrivate(path)).toBe(true);
    // A folder left by an earlier host of this name would hand its credential to this one.
    expect(forgotten).toEqual(["desk"]);
    expect(hosts.key()).toBeNull();
    expect(hosts.transport.current()?.pin).toBe("local-pin");

    let selections = 0;
    hosts.subscribeSelection(() => selections++);
    hosts.change({ kind: "select", name: "desk" });
    hosts.change({ kind: "select", name: "Desk" });
    expect(selections).toBe(1);
    expect(local.calls).toEqual(["close"]);
    expect(hosts.key()).toBe("desk");
    const endpoint = await hosts.transport.discover(
      new AbortController().signal,
    );
    expect(endpoint.pin).not.toBe("local-pin");
    expect(active(hosts.status())).toBe(1);

    const restarted = hostsOver(remoteHostFile(path)).hosts;
    expect(restarted.name()).toBe("Desk");
    // Naming a database on this computer wins over the stored choice, and does not change it.
    const named = hostsOver(remoteHostFile(path), { useStored: false }).hosts;
    expect(named.key()).toBeNull();
    expect(readFileSync(path, "utf8")).toContain('"selected": "Desk"');

    hosts.change({ kind: "remove", name: "desk" });
    expect(hosts.status()).toEqual({ selected: null, remotes: [] });
    expect(selections).toBe(2);
    expect(forgotten).toEqual(["desk", "desk"]);
  });

  it("moves requests between routes while a window keeps its endpoint", async () => {
    const remote = await server();
    const { hosts } = hostsOver(
      remoteHostFile(join(scratch(), "remotes.json")),
    );
    hosts.change({ kind: "add", name: "desk", routes: remote.routes });
    hosts.change({ kind: "select", name: "desk" });
    const statuses: Array<number | undefined> = [];
    hosts.subscribe((status) => statuses.push(active(status)));
    const endpoint = await hosts.transport.discover(
      new AbortController().signal,
    );
    const scope = windowClient(hosts, endpoint);
    const profiles = () =>
      scope.request((api) => api.reads.profiles({ query: {} }));

    expect(await profiles()).toEqual([]);
    await remote.down(1);
    expect(await profiles()).toEqual([]);
    await remote.up(1);
    expect(active(await hosts.check())).toBe(1);
    expect(await profiles()).toEqual([]);
    expect(remote.seen).toEqual(
      [1, 2, 1].map((route) => ({
        route,
        line: "GET /profiles Bearer tok_window",
      })),
    );
    expect(statuses).toContain(2);
    expect(hosts.transport.current()).toBe(endpoint);

    // A new order takes effect at once, for the same window.
    hosts.change({
      kind: "routes",
      name: "desk",
      routes: remote.routes.toReversed(),
    });
    expect(await profiles()).toEqual([]);
    expect(remote.seen.at(-1)?.route).toBe(2);
    expect(hosts.transport.current()).toBe(endpoint);
  });

  it("says that a change was not sent when no route answers", async () => {
    const remote = await server();
    const { hosts } = hostsOver(
      remoteHostFile(join(scratch(), "remotes.json")),
    );
    hosts.change({ kind: "add", name: "desk", routes: remote.routes });
    hosts.change({ kind: "select", name: "desk" });
    const endpoint = await hosts.transport.discover(
      new AbortController().signal,
    );
    const scope = windowClient(hosts, endpoint);
    await remote.down(1);
    await remote.down(2);
    const failure = await scope
      .request((api) => api.credentials.signOut())
      .catch((error: unknown) => error);
    // `write_outcome_unknown` would send the user looking for a change that never left.
    expect(failure).toBeInstanceOf(ClientFailure);
    expect(failure).toMatchObject({ code: "server_required" });
    expect(remote.seen).toEqual([]);
  });

  it("refuses what only the host itself can do", async () => {
    const remote = await server(1);
    const { hosts, local } = hostsOver(
      remoteHostFile(join(scratch(), "remotes.json")),
    );
    hosts.change({ kind: "add", name: "desk", routes: remote.routes });
    hosts.change({ kind: "select", name: "desk" });
    const { signal } = new AbortController();
    const { transport } = hosts;
    for (const result of [
      await transport.initialize({ profile: "work" }, signal),
      await transport.resetPassphrase(
        { accountPassword: "account", newPassphrase: "a new passphrase" },
        signal,
      ),
    ])
      expect(result).toMatchObject({
        ok: false,
        message: expect.stringContaining("desk"),
      });
    hosts.change({ kind: "select", name: null });
    await transport.initialize({ profile: "work" }, signal);
    expect(local.calls).toEqual(["close", "initialize"]);

    const opened: string[] = [];
    const done = async (): Promise<DesktopShellActionResult> => {
      opened.push("opened");
      return { ok: true };
    };
    let name: string | undefined = "desk";
    const shell = shellForHost(
      { openAttachment: done, revealAttachment: done, revealSnapshot: done },
      () => name,
    );
    // The same path on this computer can be another file, or a program.
    const file = { kind: "file", path: "/tmp/report.pdf" } as const;
    for (const result of [
      await shell.openAttachment(file),
      await shell.revealAttachment(file),
      await shell.revealSnapshot({ id: "0" }),
    ])
      expect(result).toMatchObject({ ok: false, code: "unavailable" });
    expect(opened).toEqual([]);
    await shell.openAttachment({ kind: "link", url: "https://example.com" });
    name = undefined;
    await shell.openAttachment(file);
    expect(opened).toHaveLength(2);
  });

  it("explains a refused change and never overwrites a damaged list", async () => {
    const path = join(scratch(), "remotes.json");
    const { hosts } = hostsOver(remoteHostFile(path));
    for (const [routes, message] of [
      [["ftp://192.168.1.20"], "http"],
      [["https://me:hunter2@desk.example-tailnet.ts.net"], "credential"],
      [["http://todo.example.com"], "https"],
      [[], "at least one route"],
    ] as const) {
      const result = hosts.change({ kind: "add", name: "desk", routes });
      expect(result.ok).toBe(false);
      const text = result.ok ? "" : result.message.toLowerCase();
      expect(text).toContain(message);
      expect(text).not.toContain("hunter2");
    }
    expect(existsSync(path)).toBe(false);

    writeFileSync(path, "{ not a list");
    const damaged = hostsOver(remoteHostFile(path)).hosts;
    expect(damaged.key()).toBeNull();
    expect(damaged.status().problem).toContain("damaged");
    expect(
      damaged.change({
        kind: "add",
        name: "desk",
        routes: ["http://192.168.1.20:4311"],
      }),
    ).toMatchObject({ ok: false, message: expect.stringContaining("damaged") });
    expect(readFileSync(path, "utf8")).toBe("{ not a list");
  });

  it("checks what a window asks for before the list sees it", () => {
    for (const value of [
      null,
      "select",
      { kind: "select" },
      { kind: "remove", name: null },
      { kind: "add", name: "desk" },
      { kind: "add", name: "desk", routes: [1] },
      { kind: "add", name: "desk", routes: ["x".repeat(3000)] },
      { kind: "routes", name: 1, routes: [] },
      { kind: "other", name: "desk" },
    ])
      expect(validateRemoteHostsChange(value)).toMatchObject({ ok: false });
    expect(
      validateRemoteHostsChange({ kind: "select", name: null, more: true }),
    ).toEqual({ ok: true, change: { kind: "select", name: null } });
  });
});

describe("a window after the app chose another host", () => {
  it("stores no credential or draft of the old host for the new one", async () => {
    const remote = await server(1);
    const folder = scratch();
    mkdirSync(folder, { recursive: true });
    const { hosts } = hostsOver(remoteHostFile(join(folder, "remotes.json")));
    hosts.change({ kind: "add", name: "desk", routes: remote.routes });
    const { saved, sent, call } = appWindow(hosts);
    await call(channels.endpoint);
    await call(channels.storeCredential, "ses_local");
    await call(channels.remoteChange, { kind: "select", name: "desk" });
    expect(sent).toContain(channels.remoteSelectionChanged);
    // Both were on their way when the choice was made.
    await call(channels.storeCredential, "ses_late");
    await call(channels.clearCredential);
    expect([...saved]).toEqual([[null, "ses_local"]]);
    expect(await call(channels.readCredential)).toBeNull();

    await call(channels.endpoint);
    await call(channels.storeCredential, "ses_remote");
    expect([...saved]).toEqual([
      [null, "ses_local"],
      ["desk", "ses_remote"],
    ]);
  });
});
