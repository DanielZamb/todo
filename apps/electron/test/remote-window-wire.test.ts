import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createClient } from "@todo/client-core";
import {
  encodeProvisioningFrame,
  type ProvisioningEndpoint,
} from "@todo/contract/provisioning";
import { vi } from "vitest";
import { task, work } from "../../../packages/client-core/test/sync-fixture.ts";
import type {
  DesktopBridge,
  HttpExchange,
  HttpRequest,
} from "../desktop/bridge.ts";
import type { DesktopTransport } from "../desktop/endpoint.ts";
import { desktopTransport } from "../desktop/endpoint.ts";
import { createDesktopHttpHost } from "../desktop/http-host.ts";
import { holdRequest } from "../desktop/http-send.ts";
import { remoteHostFile } from "../desktop/remote-hosts.ts";
import { cleanups, hostsOver, scratch, server } from "./remote-window.ts";

const { signal } = new AbortController();
const { id, version } = task("task-1", work.id);

/** Completes a Task as a window does it, over the main process's pipe. */
async function complete({ http, discover }: DesktopTransport) {
  const endpoint = await discover(signal);
  const bridge = {
    http: {
      open: (request: HttpRequest) => http.open(request),
      read: (exchange: HttpExchange) => http.read(exchange),
      cancel: async (exchange: HttpExchange) => http.cancel(exchange),
    },
  } as unknown as DesktopBridge;
  const client = createClient({
    baseUrl: endpoint.origin,
    http: createDesktopHttpHost(bridge, endpoint),
  });
  const scope = client.setScope({
    credential: "tok_window",
    profile: work.id,
  });
  return {
    read: () => scope.request((api) => api.reads.profiles({ query: {} })),
    write: () =>
      scope.request((api, profile) =>
        api.tasks.transition({
          params: { profile, task: id },
          payload: { action: "complete", from_version: version },
        }),
      ),
  };
}

const failure = (work: Promise<unknown>) =>
  work.then(
    () => "no failure",
    (error: unknown) => error,
  );

describe("a request of a window", () => {
  it("sends a change once when the first route took all of it and gave no answer", async () => {
    const bodies: string[] = [];
    const remote = await server(2, (route, request) => {
      if (route !== 1 || request.method !== "POST") return false;
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => {
        body += chunk;
      });
      request.once("end", () => {
        bodies.push(body);
        request.socket.destroy();
      });
      return true;
    });
    const { hosts } = hostsOver(
      remoteHostFile(join(scratch(), "remotes.json")),
    );
    hosts.change({ kind: "add", name: "desk", routes: remote.routes });
    hosts.change({ kind: "select", name: "desk" });
    const { write } = await complete(hosts.transport);
    expect(await failure(write())).toMatchObject({
      code: "write_outcome_unknown",
    });
    // The second route answers all the while. The change may be saved, so it is not sent there.
    expect(remote.seen.filter(({ line }) => line.startsWith("POST"))).toEqual([
      {
        route: 1,
        line: "POST /profiles/work/tasks/task-1/transition Bearer tok_window",
      },
    ]);
    expect(bodies.map((body) => JSON.parse(body))).toEqual([
      { action: "complete", from_version: version },
    ]);
  });

  it("gives up on a server of this computer that takes a request and stays silent", async () => {
    const waiting: ServerResponse[] = [];
    const arrived = [
      Promise.withResolvers<void>(),
      Promise.withResolvers<void>(),
    ];
    const peer = createServer((_request: IncomingMessage, response) => {
      waiting.push(response);
      arrived[waiting.length - 1]?.resolve();
    });
    await new Promise<void>((done) => peer.listen(0, "127.0.0.1", done));
    cleanups.push(() => {
      peer.closeAllConnections();
      peer.close();
    });
    const address = peer.address();
    if (address === null || typeof address === "string") throw new Error();
    const transport = desktopTransport(join(scratch(), "todo.db"), undefined, {
      exchange: async () =>
        encodeProvisioningFrame({
          kind: "endpoint",
          port: address.port,
          build: "a".repeat(40),
          contract_major: 1,
        } satisfies ProvisioningEndpoint),
    });
    const { read, write } = await complete(transport);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    cleanups.push(() => vi.useRealTimers());

    const reading = failure(read());
    await arrived[0]?.promise;
    vi.advanceTimersByTime(15_000);
    expect(await reading).toMatchObject({ code: "server_required" });
    const writing = failure(write());
    await arrived[1]?.promise;
    // A change gets a little longer, for its body.
    vi.advanceTimersByTime(15_100);
    expect(await writing).toMatchObject({ code: "write_outcome_unknown" });
  });

  it("keeps its Request until the answer begins, so that a time-out reaches the socket", async () => {
    const answer = Promise.withResolvers<void>();
    const begin = () => {
      const request = new Request("http://127.0.0.1:9/");
      return {
        held: new WeakRef(request),
        work: holdRequest(request, () => answer.promise),
      };
    };
    const { held, work } = begin();
    await new Promise((resolve) => setTimeout(resolve, 5));
    Bun.gc(true);
    expect(held.deref()).toBeDefined();
    answer.resolve();
    await work;
  });
});
