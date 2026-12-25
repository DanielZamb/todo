import { afterEach } from "@effect/vitest";
import { ProfileId, TaskId, Version } from "@todo/domain";
import {
  createClient,
  createRouteLadder,
  type RouteLadderOptions,
  remoteOrigin,
} from "../src/index.ts";
import { bootstrap, event } from "./patch-wires.ts";

export const lan = "http://192.168.1.20:4311";
export const tailnet = "https://host.example-tailnet.ts.net";
export const buildA = "a".repeat(40);
export const buildB = "b".repeat(40);
export const secret = "tok_never-shown";

export const timings = {
  directTimeoutMs: 60,
  tunnelTimeoutMs: 60,
  graceMs: 25,
  rememberedGraceMs: 10,
  readFreshMs: 40,
  writeFreshMs: 0,
  watchMs: 20,
  stallMs: 20,
  retryMs: 5,
};

export const refused = () =>
  Object.assign(new TypeError("connect refused"), { code: "ECONNREFUSED" });
export const cut = () =>
  Object.assign(new TypeError("socket closed"), { code: "ECONNRESET" });

export type Behavior =
  | "up"
  | "refused"
  | "silent"
  | "gateway"
  | "forbidden"
  | "portal";
export type Seen = {
  readonly route: string;
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: string;
};

/** One Todo server behind two addresses, each of which can fail on its own. */
export function network(initial: Record<string, Behavior> = {}) {
  const state = new Map<string, Behavior>(Object.entries(initial));
  const builds = new Map<string, string>();
  const ids = new Map<string, string>();
  const delays = new Map<string, number>();
  const seen: Seen[] = [];
  const probes: Array<{ route: string; authorized: boolean }> = [];
  let answer: (
    request: Request,
    route: string,
  ) => Promise<Response> | Response = () => json({ ok: true });
  const http = async (request: Request): Promise<Response> => {
    const { origin, pathname } = new URL(request.url);
    const probing = pathname === "/health";
    if (probing)
      probes.push({
        route: origin,
        authorized: request.headers.has("authorization"),
      });
    const wait = delays.get(origin);
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    switch (state.get(origin) ?? "up") {
      case "refused":
        throw refused();
      case "silent":
        return new Promise((_, reject) =>
          request.signal.addEventListener("abort", () => reject(cut())),
        );
      case "gateway":
        return new Response("bad gateway", { status: 502 });
      case "forbidden":
        return json({ code: "forbidden_host", message: "no" }, 403);
      case "portal":
        return new Response("<html>Sign in</html>", {
          headers: { "content-type": "text/html" },
        });
    }
    if (probing) {
      const host_id = ids.get(origin);
      return json({
        service: "todo-server",
        contract: "0",
        build: builds.get(origin) ?? buildA,
        contract_major: 1,
        ...(host_id !== undefined && { host_id }),
      });
    }
    seen.push({
      route: origin,
      method: request.method,
      path: pathname,
      headers: Object.fromEntries(request.headers),
      body: await request.clone().text(),
    });
    return answer(request, origin);
  };
  return {
    http,
    seen,
    probes,
    delays,
    builds,
    ids,
    set: (route: string, behavior: Behavior) => state.set(route, behavior),
    answers(next: typeof answer) {
      answer = next;
    },
  };
}

export function json(body: unknown, status = 200, major = "1") {
  return Response.json(body, {
    status,
    headers: { "X-Todo-Contract-Major": major },
  });
}

const open: Array<() => void> = [];
afterEach(() => {
  for (const close of open.splice(0)) close();
});

export function ladderOver(
  net: ReturnType<typeof network>,
  options: Partial<RouteLadderOptions> = {},
) {
  const ladder = createRouteLadder({
    routes: [lan, tailnet],
    transport: net.http,
    timings,
    ...options,
  });
  open.push(ladder.close);
  return ladder;
}

export const write = (ladder: ReturnType<typeof ladderOver>) => {
  const client = createClient({ baseUrl: remoteOrigin, http: ladder.http });
  const scope = client.setScope({
    credential: secret,
    profile: ProfileId.make("work"),
  });
  return scope.request((api, profile) =>
    api.tasks.transition({
      params: { profile, task: TaskId.make("task-1") },
      payload: { action: "complete", from_version: Version.make(7) },
    }),
  );
};

export async function until(condition: () => boolean, what: string) {
  for (let turn = 0; turn < 400; turn++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting until ${what}`);
}

/** Serves the Patch feed as the server does: a Bootstrap, or a comment when the Cursor is known. */
export function feeds(net: ReturnType<typeof network>) {
  const streams: Array<{
    readonly route: string;
    readonly cursor: string | null;
    send: (text: string) => void;
    ended: boolean;
  }> = [];
  net.answers((request, route) => {
    const cursor = request.headers.get("last-event-id");
    const stream = {
      route,
      cursor,
      send: (_text: string) => {},
      ended: false,
    };
    streams.push(stream);
    const encoder = new TextEncoder();
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          stream.send = (text) => controller.enqueue(encoder.encode(text));
          stream.send(
            cursor === null
              ? event("bootstrap", bootstrap, "cut.a+/=")
              : ":\n\n",
          );
        },
        cancel() {
          stream.ended = true;
        },
      }),
      {
        headers: {
          "content-type": "text/event-stream",
          "X-Todo-Contract-Major": "1",
        },
      },
    );
  });
  return streams;
}
