import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import {
  editDraft,
  reply,
  target,
} from "../../../packages/client-core/test/intent-fixture.ts";
import {
  frame,
  full,
  home,
  openFeed,
  refuse,
  task,
  unauthorized,
  work,
} from "../../../packages/client-core/test/sync-fixture.ts";
import type { DesktopBridge, DesktopEndpoint } from "../desktop/bridge.ts";
import { desktopHttpPipe } from "../desktop/http-pipe.ts";
import { createDesktopSession } from "../src/session/session.ts";

const token = "tok_scratch-model-credential";
export const source = { input: "keyboard", compact: false } as const;
const first = {
  origin: "http://127.0.0.1:52205",
  pin: "first",
  databaseIdentity: "same",
};
const second = { ...first, origin: "http://127.0.0.1:52206", pin: "second" };
const summary = (profile: typeof work) => ({
  ...profile,
  name: "Shared name",
  open_task_count: 1,
  inbox_task_count: 0,
});

export function setup(savedCredential: string | null = null) {
  let endpoint: DesktopEndpoint = first;
  let advertised = first;
  let saved = savedCredential;
  const signOutStarted = Promise.withResolvers<void>();
  let signOutReply: (() => Promise<Response>) | undefined;
  let quickAddReply: (url: URL, init: RequestInit) => Promise<Response> =
    async () =>
      Response.json(
        {
          title: "Pay rent",
          priority: "P2",
          tags: ["finance"],
          project: "Home",
          due_at: { kind: "date", date: "2026-12-01" },
          scheduled_at: null,
        },
        { headers: { "X-Todo-Contract-Major": "1" } },
      );
  let clearWait: Promise<void> | undefined;
  let directoryMode: "open" | "unavailable" | "rejected" = "open";
  let historyReply: (() => Response) | undefined;
  const requests: string[] = [];
  const feeds: ReturnType<typeof openFeed>[] = [];
  const writing = Promise.withResolvers<AbortSignal>();
  const delayedWrite = Promise.withResolvers<Response>();
  const payload = Promise.withResolvers<unknown>();
  const replyRead = Promise.withResolvers<void>();
  let writeId: string | undefined;
  const pipe = desktopHttpPipe(
    () => endpoint,
    async (url, init) => {
      const headers = new Headers(init.headers);
      const peer = url.origin === first.origin ? "A" : "B";
      requests.push(`${peer} ${init.method} ${url.pathname}`);
      if (headers.get("authorization") !== `Bearer ${savedCredential ?? token}`)
        return unauthorized();
      if (url.pathname === "/auth/session" && signOutReply) {
        signOutStarted.resolve();
        return signOutReply();
      }
      if (url.pathname === "/profiles") {
        if (directoryMode === "unavailable")
          throw new Error("Directory transport interrupted.");
        if (directoryMode === "rejected") return unauthorized();
        return Response.json([summary(work), summary(home)], {
          headers: { "X-Todo-Contract-Major": "1" },
        });
      }
      if (url.pathname.endsWith("/patches")) {
        const profile = url.pathname.includes("/work/") ? work : home;
        const feed = openFeed(
          frame(
            full({
              profile: { ...profile, name: "Shared name" },
              cursor: `${peer}-${profile.id}`,
              generation: "G",
              seq: 11,
              tasks: [
                task("draft", profile.id, {
                  title: `${peer} ${profile.id} Task`,
                }),
              ],
            }),
          ),
        );
        feeds.push(feed);
        return feed.respond();
      }
      if (init.method === "PATCH" && init.signal) {
        writing.resolve(init.signal);
        payload.resolve(await new Response(init.body).json());
        return delayedWrite.promise;
      }
      if (url.pathname.endsWith("/history/with-actors"))
        return (
          historyReply?.() ??
          Response.json([], { headers: { "X-Todo-Contract-Major": "1" } })
        );
      if (url.pathname.endsWith("/quick-add/parse") && init.method === "POST")
        return quickAddReply(url, init);
      throw new Error("Unexpected fixture path.");
    },
  );
  const bridge: DesktopBridge = {
    async endpoint() {
      if (advertised !== endpoint) {
        pipe.close();
        endpoint = advertised;
        delayedWrite.resolve(reply(12));
      }
      return endpoint;
    },
    credential: {
      read: async () => saved,
      store: async (value) => {
        saved = value;
      },
      clear: async () => {
        await clearWait;
        saved = null;
      },
    },
    copyText: async () => {},
    setCompact: async () => {},
    http: {
      open(request) {
        if (request.method === "PATCH") writeId = request.id;
        return pipe.open(request);
      },
      async read(exchange) {
        const result = await pipe.read(exchange);
        if (exchange.id === writeId && result === null) replyRead.resolve();
        return result;
      },
      cancel: async (exchange) => pipe.cancel(exchange),
    },
  };
  return {
    bridge,
    requests,
    feeds,
    writing: writing.promise,
    payload: payload.promise,
    replyRead: replyRead.promise,
    release: delayedWrite.resolve,
    interrupt: delayedWrite.reject,
    holdClear() {
      const clearing = Promise.withResolvers<void>();
      clearWait = clearing.promise;
      return () => clearing.resolve();
    },
    replace() {
      advertised = second;
    },
    setDirectory(mode: typeof directoryMode) {
      directoryMode = mode;
    },
    setHistory(responder: () => Response) {
      historyReply = responder;
    },
    signOutStarted: signOutStarted.promise,
    setSignOut(reply: () => Promise<Response>) {
      signOutReply = reply;
    },
    setQuickAdd(reply: (url: URL, init: RequestInit) => Promise<Response>) {
      quickAddReply = reply;
    },
  };
}

type Model = ReturnType<typeof createDesktopSession>;
export async function at(model: Model, cursor: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const view = model.getView();
    if (view.kind === "profile" && view.snapshot.cursor === cursor) return view;
    await delay(5);
  }
  assert.fail(`Expected authorized Bootstrap ${cursor}`);
}

export async function signedIn(model: Model) {
  await model.restore();
  await model.signIn("token", token, source);
  const view = model.getView();
  assert.equal(view.kind, "choosing", "Sign in must authorize the directory");
  assert.deepEqual(
    view.profiles.map(({ id, name }) => [id, name]),
    [
      ["work", "Shared name"],
      ["home", "Shared name"],
    ],
    "Preserve authorized id order and separate duplicate names",
  );
}

export async function desktopScope() {
  const { bridge, requests, feeds, holdClear } = setup();
  const model = createDesktopSession(bridge);
  try {
    await signedIn(model);
    assert.equal(
      (await bridge.credential.read()) !== null,
      true,
      "Store the accepted credential",
    );
    model.choose(work.id, source);
    const before = await at(model, "A-work");
    assert.deepEqual(
      [...before.snapshot.tasks.values()].map(({ title }) => title),
      ["A work Task"],
    );
    model.choose(home.id, source);
    assert.deepEqual(
      model.getView().kind,
      "choosing",
      "Immediately conceal the old Profile and Tasks",
    );
    const after = await at(model, "A-home");
    assert.equal(
      feeds[0]?.cancelled,
      true,
      "Switch must close the old Patch feed",
    );
    assert.deepEqual(
      [...after.snapshot.tasks.values()].map(({ title }) => title),
      ["A home Task"],
    );
    const release = holdClear();
    const closing = model.signOut(source);
    assert.deepEqual(
      model.getView(),
      { kind: "signedOut", busy: "Signing out…" },
      "Immediately conceal authorization on sign-out",
    );
    release();
    await closing;
    assert.equal(
      feeds[1]?.cancelled,
      true,
      "Sign out must close the old Patch feed",
    );
    assert.equal(
      (await bridge.credential.read()) === null,
      true,
      "Sign out must clear stored credential",
    );
    assert.deepEqual(requests, [
      "A GET /profiles",
      "A GET /profiles/work/patches",
      "A GET /profiles/home/patches",
    ]);
  } finally {
    model.close();
  }
}

export async function desktopFailure() {
  const fixture = setup();
  const initial = createDesktopSession(fixture.bridge);
  await signedIn(initial);
  initial.close();
  const model = createDesktopSession(fixture.bridge);
  try {
    fixture.setDirectory("unavailable");
    await model.restore();
    assert.deepEqual(
      model.getView(),
      {
        kind: "unavailable",
        canSignOut: true,
        error:
          "Could not complete the request. Check the Todo server and try again.",
      },
      "Interruption must keep a retryable saved credential",
    );
    assert.equal((await fixture.bridge.credential.read()) !== null, true);
    fixture.setDirectory("rejected");
    await model.retry(source);
    assert.deepEqual(
      model.getView(),
      {
        kind: "signedOut",
        error: "The credential was rejected. Sign in again.",
      },
      "A validated refusal must return to sign-in",
    );
    assert.equal(await fixture.bridge.credential.read(), null);
  } finally {
    model.close();
  }
}

export async function desktopReconnect() {
  const fixture = setup();
  const model = createDesktopSession(fixture.bridge);
  try {
    await signedIn(model);
    model.choose(work.id, source);
    await at(model, "A-work");
    const pending = model.submitIntent(editDraft, { task: target });
    assert.ok(pending);
    const signal = await fixture.writing;
    fixture.replace();
    await model.reconnect(source);
    const view = await at(model, "B-work");
    assert.equal(
      signal.aborted,
      true,
      "Endpoint replacement cancels the old write transport",
    );
    assert.deepEqual(await pending.result, {
      kind: "unknown",
      code: "write_outcome_unknown",
      recovery: { kind: "history", task: "draft" },
      reason:
        "The server may have applied this command. Inspect History before retrying.",
    });
    assert.equal(
      view.recovery?.recovery.task,
      "draft",
      "Current authorized Profile exposes History recovery",
    );
    await model.openHistory();
    const final = model.getView();
    assert.equal(final.kind, "profile");
    assert.deepEqual(final.history, {
      kind: "loaded",
      task: "draft",
      entries: [],
    });
    assert.deepEqual(
      fixture.requests,
      [
        "A GET /profiles",
        "A GET /profiles/work/patches",
        "A PATCH /profiles/work/tasks/draft",
        "B GET /profiles",
        "B GET /profiles/work/patches",
        "B GET /profiles/work/tasks/draft/history/with-actors",
      ],
      "Recovery reads History and sends no second write",
    );
  } finally {
    model.close();
  }
}

const sessionCredential = "ses_scratch-model-credential";
const signOutSuccess = () =>
  new Response(null, {
    status: 204,
    headers: { "X-Todo-Contract-Major": "1" },
  });

export async function retrySignOut() {
  const fixture = setup(sessionCredential);
  const model = createDesktopSession(fixture.bridge);
  try {
    await model.restore();
    model.choose(work.id, source);
    await at(model, "A-work");
    fixture.setSignOut(async () => {
      throw new Error("Controlled sign-out interruption");
    });
    await model.signOut(source);
    assert.equal(
      await fixture.bridge.credential.read(),
      sessionCredential,
      "A failed sign-out preserves the saved Session",
    );
    const resumed = await at(model, "A-work");
    assert.equal(resumed.signOutError, "Could not sign out. Try again.");
    fixture.setSignOut(async () =>
      refuse(500, {
        _tag: "InternalError",
        message: "Controlled sign-out refusal",
        exit_code: 1,
        exit_meaning: "server or runtime failure",
      })(),
    );
    await model.signOut(source);
    assert.equal(await fixture.bridge.credential.read(), sessionCredential);
    assert.equal(
      (await at(model, "A-work")).signOutError,
      "Could not sign out. Try again.",
    );
    fixture.setSignOut(async () => signOutSuccess());
    await model.signOut(source);
    assert.deepEqual(model.getView(), { kind: "signedOut" });
    assert.equal(await fixture.bridge.credential.read(), null);
  } finally {
    model.close();
  }
}

export async function lateSignOut() {
  const fixture = setup(sessionCredential);
  const model = createDesktopSession(fixture.bridge);
  try {
    await model.restore();
    model.choose(work.id, source);
    await at(model, "A-work");
    const response = Promise.withResolvers<Response>();
    const pending = model.submitIntent(editDraft, { task: target });
    assert.ok(pending);
    const writing = await fixture.writing;
    fixture.setSignOut(() => response.promise);
    const attempt = model.signOut(source);
    await fixture.signOutStarted;
    assert.equal(
      writing.aborted,
      true,
      "Sign out retires the dispatch without waiting for a reply",
    );
    assert.deepEqual(await pending.result, { kind: "stale_scope" });
    assert.equal(model.submitIntent(editDraft, { task: target }), undefined);
    const transitions: string[] = [];
    const unsub = model.subscribe(() => {
      const current = model.getView();
      if (current.kind === "profile")
        transitions.push(current.snapshot.profile_id);
    });
    model.choose(home.id, source);
    await at(model, "A-home");
    response.resolve(signOutSuccess());
    await attempt;
    unsub();
    assert.deepEqual(
      transitions,
      ["home"],
      "An obsolete sign-out never republishes the former Profile",
    );
    assert.equal(model.getView().kind, "profile");
    assert.equal(await fixture.bridge.credential.read(), sessionCredential);
    fixture.setSignOut(async () => unauthorized());
    await model.signOut(source);
    assert.deepEqual(model.getView(), {
      kind: "signedOut",
      error: "The credential was rejected. Sign in again.",
    });
    assert.equal(await fixture.bridge.credential.read(), null);
  } finally {
    fixture.release(reply(12));
    model.close();
  }
}
