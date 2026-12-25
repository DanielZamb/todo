import {
  existsSync,
  lstatSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { ClientFailure, parseRemoteHosts } from "@todo/client-core";
import { canLinkFiles } from "../../../scripts/test-files.ts";
import { channels } from "../desktop/bridge.ts";
import { remoteHostFile } from "../desktop/remote-hosts.ts";
import { appWindow, hostsOver, scratch, server } from "./remote-window.ts";

const signal = () => new AbortController().signal;
const names = (path: string) =>
  parseRemoteHosts(readFileSync(path, "utf8")).remotes.map(({ name }) => name);

/** A list that names desk as the host to use, and the text of it. */
async function chosenDesk(count = 1) {
  const remote = await server(count);
  const path = join(scratch(), "remotes.json");
  const { hosts } = hostsOver(remoteHostFile(path));
  hosts.change({ kind: "add", name: "desk", routes: remote.routes });
  hosts.change({ kind: "select", name: "desk" });
  return { path, remote, hosts, text: readFileSync(path, "utf8") };
}

describe("a list of remote hosts that cannot be read", () => {
  it("stops the app instead of opening the database of this computer", async () => {
    const { path, text } = await chosenDesk();
    writeFileSync(path, "{ not a list");
    const { hosts, local } = hostsOver(remoteHostFile(path));
    const status = hosts.status();
    expect(status).toMatchObject({ selected: null, stopped: true });
    expect(status.problem).toContain("damaged");
    expect(status.problem).toContain(path);

    const { saved, call } = appWindow(hosts);
    saved.set(null, "ses_local");
    expect(hosts.transport.current()).toBeUndefined();
    await expect(call(channels.endpoint)).rejects.toThrow("failed");
    expect(await call(channels.readCredential)).toBeNull();
    // Nobody can sign out of a host that the app does not know.
    await call(channels.clearCredential);
    expect([...saved]).toEqual([[null, "ses_local"]]);
    for (const result of [
      await hosts.transport.initialize({ profile: "work" }, signal()),
      await hosts.transport.resetPassphrase(
        { accountPassword: "account", newPassphrase: "a new passphrase" },
        signal(),
      ),
      hosts.change({ kind: "add", name: "studio", routes: ["10.0.0.2"] }),
      hosts.change({ kind: "select", name: "desk" }),
      hosts.change({ kind: "reload" }),
    ])
      expect(result).toMatchObject({ ok: false });
    expect(local.calls).toEqual([]);
    expect(hosts.stopped()).toBe(true);
    expect(readFileSync(path, "utf8")).toBe("{ not a list");

    // Repaired, and used without a restart.
    let selections = 0;
    hosts.subscribeSelection(() => selections++);
    writeFileSync(path, text);
    expect(await call(channels.remoteChange, { kind: "reload" })).toMatchObject(
      { ok: true, status: { selected: "desk" } },
    );
    expect(hosts.status()).not.toHaveProperty("problem");
    expect(hosts.status()).not.toHaveProperty("stopped");
    expect(selections).toBe(1);
    expect(await call(channels.endpoint)).toMatchObject({ host: "desk" });
  });

  it("uses this computer when somebody says so, and keeps the list as it is", async () => {
    const { path, text } = await chosenDesk();
    writeFileSync(path, "{ not a list");
    const { hosts } = hostsOver(remoteHostFile(path));
    let selections = 0;
    hosts.subscribeSelection(() => selections++);
    expect(hosts.change({ kind: "select", name: null })).toMatchObject({
      ok: true,
      status: { selected: null, problem: expect.stringContaining("damaged") },
    });
    expect(hosts.stopped()).toBe(false);
    expect(selections).toBe(1);
    expect(await hosts.transport.discover(signal())).toMatchObject({
      pin: "local-pin",
    });
    expect(readFileSync(path, "utf8")).toBe("{ not a list");
    // The choice lasts for this run: the next start asks again.
    expect(hostsOver(remoteHostFile(path)).hosts.stopped()).toBe(true);
    writeFileSync(path, text);
    expect(hosts.change({ kind: "reload" })).toMatchObject({ ok: true });
    expect(hosts.key()).toBe("desk");
  });

  it("does not stop an app that was told to use a database on this computer", async () => {
    const { path, text } = await chosenDesk();
    writeFileSync(path, "{ not a list");
    const { hosts } = hostsOver(remoteHostFile(path), { useStored: false });
    expect(hosts.stopped()).toBe(false);
    expect(hosts.status().problem).toContain("damaged");
    expect(hosts.transport.current()?.pin).toBe("local-pin");
    writeFileSync(path, text);
    expect(hosts.change({ kind: "reload" })).toMatchObject({ ok: true });
    expect(hosts.key()).toBeNull();
  });

  it.skipIf(!canLinkFiles)(
    "takes a link to a file that is gone for a damaged list, not for none",
    async () => {
      const { path } = await chosenDesk();
      const target = `${path}.elsewhere`;
      renameSync(path, target);
      symlinkSync(target, path);
      expect(hostsOver(remoteHostFile(path)).hosts.key()).toBe("desk");
      const text = readFileSync(target, "utf8");
      rmSync(target);
      const { hosts } = hostsOver(remoteHostFile(path));
      expect(hosts.status()).toMatchObject({
        stopped: true,
        problem: expect.stringContaining("link to a file that is not there"),
      });
      expect(
        hosts.change({
          kind: "add",
          name: "studio",
          routes: ["http://10.0.0.2"],
        }),
      ).toMatchObject({ ok: false });
      expect(existsSync(target)).toBe(false);
      expect(lstatSync(path).isSymbolicLink()).toBe(true);
      writeFileSync(target, text);
      expect(hosts.change({ kind: "reload" })).toMatchObject({ ok: true });
      expect(hosts.key()).toBe("desk");
    },
  );
});

describe("a list that something else changed", () => {
  it("keeps what another running copy stored", async () => {
    const { path, hosts: copy } = await chosenDesk();
    const { hosts } = hostsOver(remoteHostFile(path));
    copy.change({
      kind: "add",
      name: "studio",
      routes: ["http://192.168.1.30:4311"],
    });
    expect(hosts.change({ kind: "select", name: null })).toMatchObject({
      ok: true,
    });
    expect(names(path)).toEqual(["desk", "studio"]);
    expect(hosts.status().remotes.map(({ name }) => name)).toEqual([
      "desk",
      "studio",
    ]);
  });

  it("does not bring a removed host back for what it learned about its routes", async () => {
    const { path, hosts: copy } = await chosenDesk();
    const { hosts } = hostsOver(remoteHostFile(path));
    copy.change({ kind: "remove", name: "desk" });
    await hosts.transport.discover(signal());
    expect(names(path)).toEqual([]);
    // The next change finds that the host in use is gone.
    expect(
      hosts.change({ kind: "routes", name: "desk", routes: ["x"] }).ok,
    ).toBe(false);
    expect(hosts.key()).toBeNull();
  });

  it("takes over new routes of the host in use and never writes over a file it cannot read", async () => {
    const { path, remote, hosts: copy } = await chosenDesk(2);
    const { hosts } = hostsOver(remoteHostFile(path));
    copy.change({
      kind: "routes",
      name: "desk",
      routes: remote.routes.toReversed(),
    });
    hosts.change({ kind: "add", name: "studio", routes: ["http://10.0.0.2"] });
    await hosts.transport.discover(signal());
    expect(
      hosts.status().remotes[0]?.routes.map(({ url, active }) => [url, active]),
    ).toEqual([
      [remote.routes[1], true],
      [remote.routes[0], false],
    ]);

    writeFileSync(path, "{ not a list");
    expect(hosts.change({ kind: "remove", name: "studio" })).toMatchObject({
      ok: false,
      message: expect.stringContaining("damaged"),
    });
    await hosts.check();
    expect(readFileSync(path, "utf8")).toBe("{ not a list");
    // The app goes on with the host it was using.
    expect(hosts.key()).toBe("desk");
    expect(hosts.stopped()).toBe(false);
  });

  it("refuses an address that would send the credential in clear text over the internet", async () => {
    const { remote, hosts } = await chosenDesk();
    expect(
      hosts.change({
        kind: "routes",
        name: "desk",
        routes: ["http://todo.example.com"],
      }),
    ).toMatchObject({ ok: false });
    expect(hosts.status().remotes[0]?.routes.map(({ url }) => url)).toEqual(
      remote.routes,
    );
  });
});

it("says in words why the list could not be read", () => {
  const folder = scratch();
  expect(() => remoteHostFile(folder).read()).toThrow(ClientFailure);
  expect(() => remoteHostFile(folder).read()).toThrow("damaged");
});
