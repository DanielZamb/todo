import { createClient, type SpanObserver } from "@todo/client-core";
import { createDesktopHttpHost } from "../desktop/http-host.ts";

const fixture = document.documentElement.dataset.scenario;
const result = document.querySelector("#result");

function equal(observed: unknown, expected: unknown) {
  if (observed !== expected) throw new Error("Unexpected scratch result.");
}

async function readBootstrap(response: Response, signal: AbortSignal) {
  equal(response.status, 200);
  if (!response.headers.get("Content-Type")?.startsWith("text/event-stream"))
    throw new Error("Expected a Patch stream.");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing Patch stream.");
  const text = new TextDecoder();
  let wire = "";
  try {
    while (!/event: bootstrap\r?\n/u.test(wire)) {
      const part = await reader.read();
      if (part.done) throw new Error("Patch stream closed before Bootstrap.");
      wire += text.decode(part.value, { stream: true });
    }
    signal.throwIfAborted();
  } finally {
    await reader.cancel();
  }
}

async function run() {
  equal(typeof window.todo, "object");
  equal(Object.hasOwn(window, "require"), false);
  await window.todo.credential.store("m43-memory-only-credential");
  equal(await window.todo.credential.read(), "m43-memory-only-credential");
  await window.todo.credential.clear();
  equal(await window.todo.credential.read(), null);
  await window.todo.copyText("m43-memory-only-clipboard");
  const endpoint = await window.todo.endpoint();
  const { origin, pin } = endpoint;
  const requestSpans: string[] = [];
  const observe: SpanObserver = (span, trace) => {
    if (span.stage === "ipc" && span.outcome === "completed" && trace?.trace_id)
      requestSpans.push(span.stage);
  };
  const http = createDesktopHttpHost(window.todo, endpoint, observe);

  if (fixture === "external") {
    window.location.assign("https://example.invalid/todo-scratch");
    return;
  }

  if (fixture === "stock") {
    const client = createClient({ baseUrl: origin, http });
    const publicScope = client.setScope({ credential: null, profile: null });
    // These strings are fixed UUIDs for this one scratch witness.
    const trace = {
      trace_id: "a535ceb6-cdc8-4bf5-89c4-ea3f7ff1eaaa",
      request_id: "c1f8a68b-c2b7-4bd3-b75b-dd5c9a9688c8",
    };
    const health = await publicScope.request((api) => api.system.health());
    equal(health.contract_major, 1);
    const issued = await publicScope.request((api) =>
      api.signIn.signIn({
        payload: { passphrase: "m43-scratch-only-passphrase" },
      }),
    );
    await window.todo.credential.store(issued.credential);
    const credential = await window.todo.credential.read();
    equal(credential, issued.credential);
    const signal = AbortSignal.timeout(20_000);
    const response = await http(
      new Request(`${origin}/profiles/work/patches`, {
        headers: {
          Accept: "text/event-stream",
          Authorization: `Bearer ${credential}`,
          "X-Todo-Trace": trace.trace_id,
          "X-Todo-Request": trace.request_id,
        },
        signal,
      }),
    );
    await readBootstrap(response, signal);
    if (requestSpans.length < 2) throw new Error("Missing IPC Spans.");
    await window.todo.credential.clear();
    equal(await window.todo.credential.read(), null);
    if (result)
      result.textContent =
        "Health 200. Authorized Patch stream delivered Bootstrap. Credential cleared.";
  }

  if (fixture === "controlled") {
    const refused = await window.todo.http.open({
      id: crypto.randomUUID(),
      pin,
      method: "GET",
      path: `${origin}/fixture/redirect-target`,
      headers: [],
      body: null,
    });
    equal(refused.kind, "refused");
    const redirect = await window.todo.http.open({
      id: crypto.randomUUID(),
      pin,
      method: "GET",
      path: "/fixture/redirect",
      headers: [],
      body: null,
    });
    equal(redirect.kind, "failed");
    const controller = new AbortController();
    const response = await http(
      new Request(`${origin}/fixture/patches`, {
        signal: controller.signal,
      }),
    );
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Missing controlled stream.");
    equal(
      new TextDecoder().decode((await reader.read()).value),
      "event: bootstrap\ndata: controlled\n\n",
    );
    const pending = reader.read();
    controller.abort();
    let aborted = false;
    try {
      await pending;
    } catch {
      aborted = true;
    }
    equal(aborted, true);
    if (result)
      result.textContent =
        "Absolute URL refused. Redirect refused. Pending Patch read cancelled.";
  }
  document.title = "todo-m43-fixture-passed";
}

void run().catch(() => {
  if (result) result.textContent = "The preload check failed.";
  document.title = "todo-m43-fixture-failed";
});
