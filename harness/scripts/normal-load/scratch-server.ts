import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { prepareIsolation, sandboxExec } from "../../src/isolation.ts";
import { loopbackPort } from "../../src/listener.ts";
import { runGroup, startGroup, stopGroup } from "../../src/process-group.ts";

export const benchProfile = "Normal load";

/**
 * The scratch isolation profile, which also keeps every child off 4311, the
 * port an installed Todo listens on. Only the profile is written: the controls
 * that listen on 14310 and look at the person's own folders are not run, since
 * nothing here may depend on, or touch, the Todo in use on this machine.
 */
async function isolate(root: string, env: Record<string, string>) {
  const { profile } = await prepareIsolation(root, env, "outside");
  appendFileSync(
    profile,
    '(deny network-outbound (remote tcp "*:4311"))\n(deny network-bind network-inbound (local tcp "*:4311"))\n',
  );
  return profile;
}

/** One todo-server on a scratch database of its own, with the CLI beside it. */
export async function startScratchServer(options: {
  readonly root: string;
  readonly env: Record<string, string>;
  readonly name: string;
  readonly bin: string;
  /** The name of the Profile to begin with. */
  readonly profileName?: string;
}) {
  const { root, bin, profileName = benchProfile } = options;
  const home = join(root, options.name);
  const tmp = join(home, "tmp");
  await mkdir(tmp, { recursive: true, mode: 0o700 });
  const env = {
    ...options.env,
    HOME: home,
    USERPROFILE: home,
    TMPDIR: tmp,
    TODO_DB: join(home, "t.db"),
  };
  const profile = await isolate(home, env);
  const sandbox = [sandboxExec, "-f", profile] as const;
  const server = startGroup([...sandbox, join(bin, "todo-server")], {
    cwd: home,
    env: { ...env, TODO_PORT: "0" },
  });
  const pid = server.pgid;
  assert.ok(pid);
  const stop = () => stopGroup(pid);
  try {
    let port: number | undefined;
    const limit = performance.now() + 15_000;
    while (port === undefined) {
      assert.ok(server.running, `${options.name} ended: ${server.stderr}`);
      assert.ok(performance.now() < limit, `${options.name} did not listen`);
      port = loopbackPort(pid);
      if (port === undefined) await delay(40);
    }
    const cli = (args: readonly string[], stdin?: string) =>
      runGroup([...sandbox, join(bin, "todo"), ...args], {
        cwd: home,
        env,
        timeoutMs: 60_000,
        ...(stdin === undefined ? {} : { stdin }),
      });
    const passphrase = randomUUID();
    const init = await cli(
      ["init", "--profile", profileName, "--password-stdin"],
      `${passphrase}\n`,
    );
    assert.equal(init.exitCode, 0, init.stderr);
    const origin = `http://127.0.0.1:${port}`;
    let token = "";
    async function request(
      path: string,
      init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
    ) {
      const response = await fetch(origin + path, {
        method: init.method ?? "GET",
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(init.body === undefined
            ? {}
            : { "content-type": "application/json" }),
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        ...(init.signal ? { signal: init.signal } : {}),
      });
      if (!response.ok)
        assert.fail(
          `${init.method ?? "GET"} ${path}: ${response.status} ${(await response.text()).slice(0, 300)}`,
        );
      return response;
    }
    const session = await request("/auth/sessions", {
      method: "POST",
      body: { passphrase },
    });
    token = (await session.json()).credential;
    const profiles = await (await request("/profiles")).json();
    const id = profiles.find(
      (entry: { name: string }) => entry.name === profileName,
    )?.id;
    assert.ok(id);
    /** Holds an event stream open and reads what it sends, as a client does. */
    async function openStream(route: "events" | "patches") {
      const abort = new AbortController();
      const response = await request(`/profiles/${id}/${route}`, {
        signal: abort.signal,
      });
      const body = response.body;
      assert.ok(body);
      let bytes = 0;
      const drained = (async () => {
        for await (const chunk of body) bytes += chunk.byteLength;
      })().catch(() => undefined);
      return {
        bytes: () => bytes,
        async close() {
          abort.abort();
          await drained;
        },
      };
    }
    return {
      name: options.name,
      pid,
      port,
      env,
      home,
      profile,
      passphrase,
      path: `/profiles/${id}`,
      cli,
      request,
      openStream,
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

export type ScratchServer = Awaited<ReturnType<typeof startScratchServer>>;
