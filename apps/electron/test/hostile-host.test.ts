import {
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { channels, type HttpRequest } from "../desktop/bridge.ts";
import { hostCredentials, hostStates } from "../desktop/host-storage.ts";
import { desktopHttpPipe } from "../desktop/http-pipe.ts";
import { remoteHostFile } from "../desktop/remote-hosts.ts";
import { appWindow, hostsOver, scratch, server } from "./remote-window.ts";

const endpoint = { origin: "http://127.0.0.1:49157", pin: "pin" };
const request = (
  fields: Partial<HttpRequest> & Pick<HttpRequest, "pin">,
): HttpRequest => ({
  id: crypto.randomUUID(),
  method: "GET",
  path: "/profiles",
  headers: [],
  body: null,
  ...fields,
});

describe("a short JSON answer that stops before its end", () => {
  const partial = (cancelled: () => void) =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"service":'));
        },
        cancel: cancelled,
      }),
      {
        headers: { "Content-Type": "application/json", "Content-Length": "64" },
      },
    );

  it("fails after the silence that any other body may have, and frees its place", async () => {
    let cancelled = 0;
    const signals: AbortSignal[] = [];
    const pipe = desktopHttpPipe(
      () => endpoint,
      async (_url, { signal }) => {
        if (signal) signals.push(signal);
        return partial(() => {
          cancelled++;
        });
      },
      30,
    );
    // More than the 32 requests that one window may have open.
    for (let turn = 0; turn < 3; turn++) {
      const replies = await Promise.all(
        Array.from({ length: 16 }, () =>
          pipe.open(request({ pin: endpoint.pin, inline: true })),
        ),
      );
      expect(replies).toEqual(
        Array.from({ length: 16 }, () => ({ kind: "failed" })),
      );
    }
    expect(cancelled).toBe(48);
    expect(signals.every(({ aborted }) => aborted)).toBe(true);
  });

  it("may take longer than that as a whole", async () => {
    const parts = ['{"a"', ":", "1", "}"];
    const pipe = desktopHttpPipe(
      () => endpoint,
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            async pull(controller) {
              await new Promise((resolve) => setTimeout(resolve, 60));
              const part = parts.shift();
              if (part === undefined) controller.close();
              else controller.enqueue(new TextEncoder().encode(part));
            },
          }),
          {
            headers: {
              "Content-Type": "application/json",
              "Content-Length": "7",
            },
          },
        ),
      150,
    );
    const reply = await pipe.open(request({ pin: endpoint.pin, inline: true }));
    expect(reply).toMatchObject({ kind: "response", streaming: false });
    expect(
      reply.kind === "response" && new TextDecoder().decode(reply.body),
    ).toBe('{"a":1}');
  });
});

describe("a window that did not hear of another host", () => {
  async function twoHosts() {
    const desk = await server(1);
    const studio = await server(1);
    const { hosts } = hostsOver(
      remoteHostFile(join(scratch(), "remotes.json")),
    );
    hosts.change({ kind: "add", name: "desk", routes: desk.routes });
    hosts.change({ kind: "add", name: "studio", routes: studio.routes });
    hosts.change({ kind: "select", name: "desk" });
    const window = appWindow(hosts);
    window.saved.set("desk", "tok_desk").set("studio", "tok_studio");
    const send = async (
      token: string,
      fields: Partial<HttpRequest> = {},
    ): Promise<unknown> => {
      const { pin } = (await window.call(channels.endpoint)) as HttpRequest;
      return window.call(
        channels.httpOpen,
        request({
          pin,
          headers: [["Authorization", `Bearer ${token}`]],
          ...fields,
        }),
      );
    };
    return { desk, studio, hosts, window, send };
  }

  it("cannot send the credential of the old host to the new one", async () => {
    const { desk, studio, hosts, window, send } = await twoHosts();
    expect(await window.call(channels.readCredential)).toBe("tok_desk");
    expect(await send("tok_desk")).toMatchObject({ kind: "response" });
    expect(desk.seen.map(({ line }) => line)).toEqual([
      "GET /profiles Bearer tok_desk",
    ]);

    hosts.change({ kind: "select", name: "studio" });
    const refused = {
      kind: "refused",
      message:
        "Todo uses another host now, so this window sent nothing. Close the window and open it again.",
    };
    expect(await send("tok_desk")).toEqual(refused);
    // Nor what somebody types into the old window.
    expect(
      await send("", {
        method: "POST",
        path: "/auth/session",
        headers: [["Content-Type", "application/json"]],
        body: new TextEncoder().encode('{"passphrase":"of the desk"}'),
      }),
    ).toEqual(refused);
    expect(studio.seen).toEqual([]);

    // A window that starts its Session again reads the credential of the new host.
    expect(await window.call(channels.readCredential)).toBe("tok_studio");
    expect(await send("tok_studio")).toMatchObject({ kind: "response" });
    expect(studio.seen.map(({ line }) => line)).toEqual([
      "GET /profiles Bearer tok_studio",
    ]);
    expect(desk.seen).toHaveLength(1);
  });

  it("sends nothing to this computer either", async () => {
    const { hosts, window, send } = await twoHosts();
    await window.call(channels.readCredential);
    hosts.change({ kind: "select", name: null });
    expect(await send("tok_desk")).toMatchObject({
      kind: "refused",
      message: expect.stringContaining("another host now"),
    });
  });
});

describe("a link in place of the folder of a remote host", () => {
  function planted(place: "before" | "after") {
    const userData = scratch();
    const target = join(userData, "elsewhere");
    mkdirSync(target);
    const hostKey = () => "desk";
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
    const folder = join(userData, "remote-desk");
    if (place === "after") {
      credentials.store("tok_desk");
      states.current().setQuickAddDraft("home", "Buy milk");
      expect(readdirSync(folder).sort()).toEqual(["credential", "state.json"]);
      rmSync(folder, { recursive: true });
    }
    symlinkSync(target, folder, "junction");
    return { userData, target, folder, credentials, states };
  }

  it.each(["before", "after"] as const)(
    "gets no credential and no draft: planted %s the first use",
    (place) => {
      const { target, credentials, states } = planted(place);
      const refused = "The folder of this remote host is a link or a file.";
      expect(() => credentials.store("tok_desk")).toThrow(refused);
      expect(() => credentials.read()).toThrow(refused);
      expect(() => credentials.clear()).toThrow(refused);
      expect(() =>
        states.current().setQuickAddDraft("home", "Buy milk"),
      ).toThrow(refused);
      expect(readdirSync(target)).toEqual([]);
    },
  );

  it("is not followed when it leads nowhere, and a file is no folder either", () => {
    const { userData, target, folder, credentials } = planted("before");
    rmSync(target, { recursive: true });
    expect(() => credentials.store("tok_desk")).toThrow("is a link or a file");
    expect(readdirSync(userData)).toEqual(["remote-desk"]);
    rmSync(folder);
    writeFileSync(folder, "");
    expect(() => credentials.store("tok_desk")).toThrow("is a link or a file");
  });

  it("lets a window open, which then can choose another host", async () => {
    const { states } = planted("before");
    const { hosts } = hostsOver(
      remoteHostFile(join(scratch(), "remotes.json")),
    );
    const window = appWindow(hosts, {
      native: {
        get stateStore() {
          return states.current();
        },
      },
    });
    await expect(
      window.call(channels.stateSetLastProfileId, "home"),
    ).rejects.toThrow("Todo bridge operation failed.");
    expect(
      await window.call(channels.remoteChange, { kind: "select", name: null }),
    ).toMatchObject({ ok: true });
  });
});
