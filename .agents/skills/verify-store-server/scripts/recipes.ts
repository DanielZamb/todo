import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createSyntheticLegacyFixture } from "./migrator-fixture.ts";
import { loadAuth, loadState, type ServerState } from "./runtime.ts";

export const FEATURE_NAMES = [
  "health-and-auth",
  "tasks-and-occ",
  "dependencies-and-sse",
  "snapshots-and-migrator",
] as const;

export type FeatureName = (typeof FEATURE_NAMES)[number];

interface HttpTranscriptEntry {
  readonly feature: FeatureName;
  readonly label: string;
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly headers: Readonly<Record<string, string | null>>;
  readonly body: unknown;
}

interface SseCapturedFrame {
  readonly event: string | null;
  readonly id: string | null;
  readonly data: unknown;
  readonly comment: string | null;
}

export interface FeatureOutcome {
  readonly feature: FeatureName;
  readonly ok: boolean;
  readonly assertions: number;
  readonly durationMs: number;
  readonly detail: Readonly<Record<string, unknown>>;
}

export interface DriveSummary {
  readonly ok: boolean;
  readonly runId: string;
  readonly completedAt: string;
  readonly featureSelection: "all" | FeatureName;
  readonly features: readonly FeatureOutcome[];
  readonly evidenceFiles: {
    readonly httpTranscript: string;
    readonly sseTrace: string | null;
    readonly migratorReceipt: string | null;
    readonly sqliteReadback: string;
  };
}

function assertCheck(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Verification assertion failed: ${message}`);
  }
}

function redactString(input: string, secrets: ReadonlySet<string>): string {
  let out = input;
  for (const secret of secrets) {
    if (secret.length > 0 && out.includes(secret)) {
      out = out.replaceAll(secret, "[REDACTED]");
    }
  }
  return out;
}

function redactUnknown(value: unknown, secrets: ReadonlySet<string>): unknown {
  if (typeof value === "string") {
    return redactString(value, secrets);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactUnknown(item, secrets));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = redactUnknown(val, secrets);
    }
    return out;
  }
  return value;
}

function assertNoLeakedSecret(
  text: string,
  secrets: ReadonlySet<string>,
): void {
  for (const secret of secrets) {
    if (secret.length > 0 && text.includes(secret)) {
      throw new Error(
        "Refusing to write artifact containing an unredacted secret",
      );
    }
  }
}

class DriveContext {
  readonly state: ServerState;
  readonly passphrase: string;
  readonly sessionCredential: string;
  readonly secrets = new Set<string>();
  readonly transcript: HttpTranscriptEntry[] = [];
  sseTrace: Record<string, unknown> | null = null;
  migratorReceipt: Record<string, unknown> | null = null;

  constructor(
    state: ServerState,
    passphrase: string,
    sessionCredential: string,
  ) {
    this.state = state;
    this.passphrase = passphrase;
    this.sessionCredential = sessionCredential;
    this.secrets.add(passphrase);
    this.secrets.add(sessionCredential);
  }

  async call(
    feature: FeatureName,
    label: string,
    method: string,
    path: string,
    options: {
      readonly bearer?: string | null;
      readonly payload?: unknown;
      readonly extraHeaders?: Readonly<Record<string, string>>;
      readonly expectedStatus?: number | readonly number[];
    } = {},
  ): Promise<{
    readonly status: number;
    readonly headers: Headers;
    readonly body: unknown;
  }> {
    const headers: Record<string, string> = { ...(options.extraHeaders ?? {}) };
    if (options.bearer !== null) {
      headers.authorization = `Bearer ${options.bearer ?? this.sessionCredential}`;
    }
    let bodyText: string | undefined;
    if (options.payload !== undefined) {
      headers["content-type"] = "application/json";
      bodyText = JSON.stringify(options.payload);
    }

    const res = await fetch(`${this.state.baseUrl}${path}`, {
      method,
      headers,
      ...(bodyText !== undefined ? { body: bodyText } : {}),
      signal: AbortSignal.timeout(15_000),
    });

    const rawText = await res.text();
    let parsed: unknown = null;
    if (rawText.length > 0) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = rawText;
      }
    }

    if (
      parsed !== null &&
      typeof parsed === "object" &&
      "credential" in parsed &&
      typeof (parsed as { credential?: unknown }).credential === "string"
    ) {
      this.secrets.add((parsed as { credential: string }).credential);
    }

    this.transcript.push({
      feature,
      label,
      method,
      path,
      status: res.status,
      headers: {
        "cache-control": res.headers.get("cache-control"),
        "content-type": res.headers.get("content-type"),
        "x-todo-contract-major": res.headers.get("x-todo-contract-major"),
      },
      body: redactUnknown(parsed, this.secrets),
    });

    if (options.expectedStatus !== undefined) {
      const allowed = Array.isArray(options.expectedStatus)
        ? options.expectedStatus
        : [options.expectedStatus];
      assertCheck(
        allowed.includes(res.status),
        `${label} (${method} ${path}) returned HTTP ${res.status}, expected ${allowed.join("|")}: ${redactString(rawText, this.secrets)}`,
      );
    }

    return { status: res.status, headers: res.headers, body: parsed };
  }
}

async function openSseStream(
  baseUrl: string,
  path: string,
  bearer: string,
  headers: Readonly<Record<string, string>> = {},
) {
  const controller = new AbortController();
  const res = await fetch(`${baseUrl}${path}`, {
    method: "GET",
    headers: {
      authorization: `Bearer ${bearer}`,
      accept: "text/event-stream",
      ...headers,
    },
    signal: controller.signal,
  });
  assertCheck(res.status === 200, `SSE ${path} returned HTTP ${res.status}`);
  const contentType = res.headers.get("content-type") ?? "";
  assertCheck(
    contentType.includes("text/event-stream"),
    `SSE ${path} expected text/event-stream, got ${contentType}`,
  );
  assertCheck(
    res.headers.get("cache-control") === "no-store",
    `SSE ${path} expected cache-control: no-store`,
  );
  const body = res.body;
  assertCheck(body !== null, `SSE ${path} missing response stream body`);
  const reader = (body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const queue: SseCapturedFrame[] = [];

  const parseBlock = (block: string): SseCapturedFrame | null => {
    const lines = block.split("\n");
    let event: string | null = null;
    let id: string | null = null;
    let comment: string | null = null;
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith(":")) {
        comment = line.slice(1).trim();
      } else if (line.startsWith("event:")) {
        event = line.slice(6).trim();
      } else if (line.startsWith("id:")) {
        id = line.slice(3).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (
      event === null &&
      id === null &&
      comment === null &&
      dataLines.length === 0
    ) {
      return null;
    }

    let data: unknown = null;
    if (dataLines.length > 0) {
      const joined = dataLines.join("\n");
      try {
        data = JSON.parse(joined);
      } catch {
        data = joined;
      }
    }
    return { event, id, data, comment };
  };

  const pumpUntil = async (
    predicate: (frame: SseCapturedFrame) => boolean,
    timeoutMs: number,
  ): Promise<SseCapturedFrame[]> => {
    const collected: SseCapturedFrame[] = [];
    const deadline = Date.now() + timeoutMs;

    const drainQueue = (): SseCapturedFrame | undefined => {
      while (queue.length > 0) {
        const next = queue.shift();
        if (!next) continue;
        collected.push(next);
        if (predicate(next)) return next;
      }
      return undefined;
    };

    const existing = drainQueue();
    if (existing) return collected;

    while (Date.now() < deadline) {
      const remaining = Math.max(10, deadline - Date.now());
      const readPromise = reader.read();
      const timeoutPromise = Bun.sleep(remaining).then(() => ({
        timedOut: true as const,
      }));
      const winner = await Promise.race([
        readPromise.then((res) => ({ timedOut: false as const, res })),
        timeoutPromise,
      ]);
      if (winner.timedOut) {
        throw new Error(`Timed out waiting for SSE frame on ${path}`);
      }
      if (winner.res.done) break;
      buffer += decoder
        .decode(winner.res.value, { stream: true })
        .replaceAll("\r\n", "\n");
      while (true) {
        const sep = buffer.indexOf("\n\n");
        if (sep < 0) break;
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const frame = parseBlock(block);
        if (frame) queue.push(frame);
      }
      const hit = drainQueue();
      if (hit) return collected;
    }
    throw new Error(
      `SSE stream ended or timed out before expected frame on ${path}`,
    );
  };

  return {
    nextEvent: async (
      eventName?: string,
      timeoutMs = 8_000,
    ): Promise<{
      readonly target: SseCapturedFrame;
      readonly frames: readonly SseCapturedFrame[];
    }> => {
      const frames = await pumpUntil(
        (frame) =>
          frame.event !== null &&
          (eventName === undefined || frame.event === eventName),
        timeoutMs,
      );
      const target = frames.at(-1);
      assertCheck(
        target !== undefined,
        `Expected SSE event ${eventName ?? "any"}`,
      );
      return { target: target as SseCapturedFrame, frames };
    },
    close: async () => {
      controller.abort();
      await reader.cancel().catch(() => undefined);
    },
  };
}

async function runHealthAndAuth(ctx: DriveContext): Promise<FeatureOutcome> {
  const started = Date.now();
  let assertions = 0;

  const health = await ctx.call("health-and-auth", "health", "GET", "/health", {
    bearer: null,
    expectedStatus: 200,
  });
  const hBody = health.body as Record<string, unknown>;
  assertCheck(hBody.service === "todo-server", "health.service");
  assertCheck(hBody.contract_major === 1, "health.contract_major");
  assertCheck(
    health.headers.get("x-todo-contract-major") === "1",
    "health header x-todo-contract-major",
  );
  assertions += 3;

  const openapi = await ctx.call(
    "health-and-auth",
    "openapi",
    "GET",
    "/openapi.json",
    {
      bearer: null,
      expectedStatus: 200,
    },
  );
  const spec = openapi.body as Record<string, unknown>;
  assertCheck(
    typeof spec.openapi === "string" && typeof spec.paths === "object",
    "openapi spec",
  );
  assertions += 1;

  const evilOrigin = await ctx.call(
    "health-and-auth",
    "origin-refusal",
    "GET",
    "/health",
    {
      bearer: null,
      extraHeaders: { origin: "https://evil.example" },
      expectedStatus: 403,
    },
  );
  assertCheck(
    (evilOrigin.body as Record<string, unknown>).code === "forbidden_origin",
    "origin refusal code",
  );
  assertions += 1;

  const sessionSignIn = await ctx.call(
    "health-and-auth",
    "sign-in",
    "POST",
    "/auth/sessions",
    {
      bearer: null,
      payload: { passphrase: ctx.passphrase },
      expectedStatus: 200,
    },
  );
  const freshSession = (sessionSignIn.body as { credential: string })
    .credential;
  assertCheck(freshSession.startsWith("ses_"), "session prefix");
  assertions += 1;

  const whoami = await ctx.call(
    "health-and-auth",
    "whoami-session",
    "GET",
    "/auth/session",
    {
      bearer: freshSession,
      expectedStatus: 200,
    },
  );
  const whoamiBody = whoami.body as Record<string, unknown>;
  assertCheck(
    whoami.headers.get("cache-control") === "no-store",
    "whoami no-store",
  );
  assertCheck(whoamiBody.kind === "session", "whoami kind");
  assertCheck(
    !("credential" in whoamiBody) && !("secret_hash" in whoamiBody),
    "no secret leak",
  );
  assertions += 3;

  const issue = await ctx.call(
    "health-and-auth",
    "issue-ro-token",
    "POST",
    "/auth/tokens",
    {
      payload: {
        name: "verify-ro",
        profile: ctx.state.profile,
        scope: "read-only",
      },
      expectedStatus: 200,
    },
  );
  const roToken = (issue.body as { credential: string }).credential;
  assertCheck(roToken.startsWith("tok_"), "issued token prefix");
  assertions += 1;

  const listTokens = await ctx.call(
    "health-and-auth",
    "list-tokens",
    "GET",
    "/auth/tokens",
    {
      expectedStatus: 200,
    },
  );
  const tokens = listTokens.body as Array<{ readonly name: string | null }>;
  assertCheck(
    tokens.some((t) => t.name === "verify-ro"),
    "token appears in list",
  );
  assertions += 1;

  await ctx.call(
    "health-and-auth",
    "ro-token-read-tasks",
    "GET",
    `/profiles/${ctx.state.profile}/tasks`,
    { bearer: roToken, expectedStatus: 200 },
  );
  await ctx.call(
    "health-and-auth",
    "ro-token-write-refused",
    "POST",
    `/profiles/${ctx.state.profile}/tasks`,
    { bearer: roToken, payload: { title: "Should fail" }, expectedStatus: 403 },
  );
  await ctx.call(
    "health-and-auth",
    "ro-token-diagnostics-refused",
    "GET",
    "/diagnostics",
    {
      bearer: roToken,
      expectedStatus: 403,
    },
  );
  const diag = await ctx.call(
    "health-and-auth",
    "owner-diagnostics",
    "GET",
    "/diagnostics",
    {
      expectedStatus: 200,
    },
  );
  assertCheck(
    diag.headers.get("cache-control") === "no-store",
    "diagnostics no-store",
  );
  assertions += 4;

  await ctx.call(
    "health-and-auth",
    "revoke-token",
    "DELETE",
    "/auth/tokens/verify-ro",
    {
      expectedStatus: [200, 204],
    },
  );
  await ctx.call(
    "health-and-auth",
    "revoked-token-401",
    "GET",
    "/auth/session",
    {
      bearer: roToken,
      expectedStatus: 401,
    },
  );
  await ctx.call(
    "health-and-auth",
    "sign-out-extra-session",
    "DELETE",
    "/auth/session",
    {
      bearer: freshSession,
      expectedStatus: [200, 204],
    },
  );
  assertions += 3;

  return {
    feature: "health-and-auth",
    ok: true,
    assertions,
    durationMs: Date.now() - started,
    detail: { tokenName: "verify-ro", diagnosticsChecked: true },
  };
}

async function runTasksAndOcc(ctx: DriveContext): Promise<FeatureOutcome> {
  const started = Date.now();
  const profile = ctx.state.profile;
  let assertions = 0;

  const created = await ctx.call(
    "tasks-and-occ",
    "create-task",
    "POST",
    `/profiles/${profile}/tasks`,
    {
      payload: { title: "Verify task A", priority: "P2", energy: 3 },
      expectedStatus: 200,
    },
  );
  const task = created.body as {
    readonly id: string;
    readonly version: number;
    readonly status: string;
  };
  assertCheck(
    task.version === 1 && task.status === "open",
    "created task v1 open",
  );
  assertions += 1;

  const shown = await ctx.call(
    "tasks-and-occ",
    "show-task",
    "GET",
    `/profiles/${profile}/tasks/${task.id}`,
    { expectedStatus: 200 },
  );
  assertCheck(
    (shown.body as { readonly title: string }).title === "Verify task A",
    "show task title matches",
  );
  assertions += 1;

  const edited = await ctx.call(
    "tasks-and-occ",
    "edit-task-v1",
    "PATCH",
    `/profiles/${profile}/tasks/${task.id}`,
    {
      payload: {
        from_version: 1,
        changes: { title: "Verify task A v2", priority: "P1" },
      },
      expectedStatus: 200,
    },
  );
  assertCheck(
    (edited.body as { readonly version: number }).version === 2,
    "edited task v2",
  );
  assertions += 1;

  const conflict = await ctx.call(
    "tasks-and-occ",
    "stale-occ-conflict",
    "PATCH",
    `/profiles/${profile}/tasks/${task.id}`,
    {
      payload: {
        from_version: 1,
        changes: { title: "Stale write" },
      },
      expectedStatus: 409,
    },
  );
  const conflictBody = conflict.body as {
    readonly _tag: string;
    readonly exit_code: number;
    readonly latest: { readonly version: number; readonly title: string };
  };
  assertCheck(
    conflictBody._tag === "Conflict" &&
      conflictBody.exit_code === 4 &&
      conflictBody.latest.version === 2 &&
      conflictBody.latest.title === "Verify task A v2",
    "409 conflict carries latest v2",
  );
  assertions += 1;

  const history = await ctx.call(
    "tasks-and-occ",
    "history-with-actors",
    "GET",
    `/profiles/${profile}/tasks/${task.id}/history/with-actors`,
    { expectedStatus: 200 },
  );
  const entries = history.body as ReadonlyArray<{
    readonly outcome: string;
    readonly actor_kind: string;
  }>;
  assertCheck(
    entries.some(
      (e) => e.outcome === "committed" && e.actor_kind === "session",
    ) &&
      entries.some(
        (e) => e.outcome === "rejected" && e.actor_kind === "session",
      ),
    "history records both committed and rejected session entries",
  );
  assertions += 1;

  const completed = await ctx.call(
    "tasks-and-occ",
    "complete-task",
    "POST",
    `/profiles/${profile}/tasks/${task.id}/transition`,
    {
      payload: { from_version: 2, action: "complete" },
      expectedStatus: 200,
    },
  );
  assertCheck(
    (completed.body as { readonly version: number; readonly status: string })
      .status === "done" &&
      (completed.body as { readonly version: number }).version === 3,
    "completed v3",
  );
  assertions += 1;

  const reopened = await ctx.call(
    "tasks-and-occ",
    "reopen-task",
    "POST",
    `/profiles/${profile}/tasks/${task.id}/transition`,
    {
      payload: { from_version: 3, action: "reopen" },
      expectedStatus: 200,
    },
  );
  assertCheck(
    (reopened.body as { readonly version: number; readonly status: string })
      .status === "open" &&
      (reopened.body as { readonly version: number }).version === 4,
    "reopened v4",
  );
  assertions += 1;

  const deleted = await ctx.call(
    "tasks-and-occ",
    "delete-task",
    "DELETE",
    `/profiles/${profile}/tasks/${task.id}?from_version=4`,
    { expectedStatus: 200 },
  );
  assertCheck(
    (
      deleted.body as {
        readonly version: number;
        readonly deleted_at: string | null;
      }
    ).deleted_at !== null &&
      (deleted.body as { readonly version: number }).version === 5,
    "deleted v5",
  );
  assertions += 1;

  return {
    feature: "tasks-and-occ",
    ok: true,
    assertions,
    durationMs: Date.now() - started,
    detail: { taskId: task.id, historyCount: entries.length },
  };
}

async function runDependenciesAndSse(
  ctx: DriveContext,
): Promise<FeatureOutcome> {
  const started = Date.now();
  const profile = ctx.state.profile;
  let assertions = 0;

  const taskX = (
    await ctx.call(
      "dependencies-and-sse",
      "create-blocker-x",
      "POST",
      `/profiles/${profile}/tasks`,
      {
        payload: { title: "Blocker X", energy: 2 },
        expectedStatus: 200,
      },
    )
  ).body as { readonly id: string; readonly version: number };

  const taskY = (
    await ctx.call(
      "dependencies-and-sse",
      "create-dependent-y",
      "POST",
      `/profiles/${profile}/tasks`,
      {
        payload: { title: "Dependent Y", energy: 3 },
        expectedStatus: 200,
      },
    )
  ).body as { readonly id: string; readonly version: number };

  const liveStream = await openSseStream(
    ctx.state.baseUrl,
    `/profiles/${profile}/patches`,
    ctx.sessionCredential,
    { "x-todo-client": "cli" },
  );

  let bootstrapCursor = "";
  let patchCursor = "";
  let bootstrapFrame: SseCapturedFrame;
  let patchFrame: SseCapturedFrame;

  try {
    const boot = await liveStream.nextEvent("bootstrap");
    bootstrapFrame = boot.target;
    const bootData = bootstrapFrame.data as {
      readonly kind: string;
      readonly cursor: string;
    };
    bootstrapCursor = bootstrapFrame.id ?? "";
    assertCheck(
      bootData.kind === "bootstrap" &&
        bootstrapCursor.length > 0 &&
        bootData.cursor === bootstrapCursor,
      "bootstrap cursor matches frame id",
    );
    assertions += 1;

    const depRes = await ctx.call(
      "dependencies-and-sse",
      "add-dependency-y-on-x",
      "POST",
      `/profiles/${profile}/tasks/${taskY.id}/dependencies`,
      {
        payload: { blocker_id: taskX.id, from_version: 1 },
        expectedStatus: 200,
      },
    );
    const depBody = depRes.body as {
      readonly outcome: string;
      readonly from_version: number;
      readonly to_version: number;
    };
    assertCheck(
      depBody.outcome === "added" &&
        depBody.from_version === 1 &&
        depBody.to_version === 2,
      "dependency added v1 -> v2",
    );
    assertions += 1;

    const patchEv = await liveStream.nextEvent("patch");
    patchFrame = patchEv.target;
    const patchData = patchFrame.data as {
      readonly kind: string;
      readonly predecessor: string;
      readonly dependencies: { readonly added: readonly unknown[] };
    };
    patchCursor = patchFrame.id ?? "";
    assertCheck(
      patchData.kind === "patch" &&
        patchCursor.length > 0 &&
        patchData.predecessor === bootstrapCursor &&
        patchData.dependencies.added.length === 1,
      "live patch chains predecessor cursor and includes added edge",
    );
    assertions += 1;
  } finally {
    await liveStream.close();
  }

  const cycleRes = await ctx.call(
    "dependencies-and-sse",
    "cycle-refusal",
    "POST",
    `/profiles/${profile}/tasks/${taskX.id}/dependencies`,
    {
      payload: { blocker_id: taskY.id, from_version: 1 },
      expectedStatus: 422,
    },
  );
  const cycleBody = cycleRes.body as {
    readonly code: string;
    readonly details: { readonly path: readonly string[] };
  };
  assertCheck(
    cycleBody.code === "dependency_cycle" &&
      Array.isArray(cycleBody.details.path) &&
      cycleBody.details.path.length >= 2,
    "422 dependency_cycle refusal with path",
  );
  assertions += 1;

  const blockedComplete = await ctx.call(
    "dependencies-and-sse",
    "blocked-complete-refusal",
    "POST",
    `/profiles/${profile}/tasks/${taskY.id}/transition`,
    {
      payload: { from_version: 2, action: "complete" },
      expectedStatus: 422,
    },
  );
  assertCheck(
    (blockedComplete.body as { readonly code: string }).code === "blocked",
    "422 blocked completion refusal",
  );
  assertions += 1;

  const graphRes = await ctx.call(
    "dependencies-and-sse",
    "graph-y",
    "GET",
    `/profiles/${profile}/tasks/${taskY.id}/graph`,
    { expectedStatus: 200 },
  );
  const graphBody = graphRes.body as {
    readonly ancestors: readonly string[];
    readonly nodes: ReadonlyArray<{
      readonly task: { readonly id: string };
      readonly blocked: boolean;
      readonly remaining_energy: { readonly energy: number };
    }>;
  };
  const yNode = graphBody.nodes.find((n) => n.task.id === taskY.id);
  assertCheck(
    graphBody.ancestors.includes(taskX.id) &&
      yNode !== undefined &&
      yNode.blocked === true &&
      yNode.remaining_energy.energy === 5,
    "graph Y includes blocker X, blocked=true, remaining_energy=5",
  );
  assertions += 1;

  const resumeStream = await openSseStream(
    ctx.state.baseUrl,
    `/profiles/${profile}/patches`,
    ctx.sessionCredential,
    { "last-event-id": bootstrapCursor, "x-todo-client": "cli" },
  );
  let resumeFrames: readonly SseCapturedFrame[] = [];
  try {
    const resumed = await resumeStream.nextEvent("patch");
    resumeFrames = resumed.frames;
    assertCheck(
      !resumed.frames.some((f) => f.event === "bootstrap"),
      "resume does not re-emit bootstrap",
    );
    assertCheck(
      resumed.target.id === patchCursor,
      "resume delivers missed patch cursor1",
    );
    assertions += 2;
  } finally {
    await resumeStream.close();
  }

  const badCursorStream = await openSseStream(
    ctx.state.baseUrl,
    `/profiles/${profile}/patches`,
    ctx.sessionCredential,
    { "last-event-id": "invalid-cursor", "x-todo-client": "cli" },
  );
  let invalidResetFrame: SseCapturedFrame;
  try {
    const resetEv = await badCursorStream.nextEvent("reset");
    invalidResetFrame = resetEv.target;
    assertCheck(
      (invalidResetFrame.data as { readonly reason: string }).reason ===
        "cursor_invalid",
      "invalid cursor emits reset cursor_invalid",
    );
    assertions += 1;
  } finally {
    await badCursorStream.close();
  }

  const legacyStream = await openSseStream(
    ctx.state.baseUrl,
    `/profiles/${profile}/events`,
    ctx.sessionCredential,
    { "last-event-id": "0", "x-todo-client": "cli" },
  );
  let legacyFrames: readonly SseCapturedFrame[] = [];
  try {
    const opEv = await legacyStream.nextEvent("operation");
    legacyFrames = opEv.frames;
    assertCheck(
      opEv.frames.some((f) => f.event === "ready") &&
        opEv.target.event === "operation",
      "legacy /events emits ready and operation",
    );
    assertions += 1;
  } finally {
    await legacyStream.close();
  }

  ctx.sseTrace = {
    ...(ctx.sseTrace ?? {}),
    dependencies: {
      taskX: taskX.id,
      taskY: taskY.id,
      bootstrapCursor,
      patchCursor,
      bootstrapFrame,
      patchFrame,
      resumeFrames,
      invalidResetFrame,
      legacyFramesCount: legacyFrames.length,
      legacySampleOperation: legacyFrames.at(-1) ?? null,
    },
  };

  return {
    feature: "dependencies-and-sse",
    ok: true,
    assertions,
    durationMs: Date.now() - started,
    detail: { taskX: taskX.id, taskY: taskY.id, patchCursor },
  };
}

async function runSnapshotsAndMigrator(
  ctx: DriveContext,
): Promise<FeatureOutcome> {
  const started = Date.now();
  const profile = ctx.state.profile;
  let assertions = 0;

  const snapCreated = await ctx.call(
    "snapshots-and-migrator",
    "create-snapshot",
    "POST",
    "/snapshots",
    {
      payload: { reason: "verify-checkpoint" },
      expectedStatus: 200,
    },
  );
  const snap = snapCreated.body as {
    readonly id: string;
    readonly seq: number;
    readonly schema_version: number;
  };
  assertCheck(
    typeof snap.id === "string" && snap.schema_version === 10,
    "snapshot manifest schema_version=10",
  );
  assertions += 1;

  const snapList = await ctx.call(
    "snapshots-and-migrator",
    "list-snapshots",
    "GET",
    "/snapshots",
    {
      expectedStatus: 200,
    },
  );
  const listed = (
    snapList.body as {
      readonly snapshots: ReadonlyArray<{ readonly id: string }>;
    }
  ).snapshots;
  assertCheck(
    listed.some((s) => s.id === snap.id),
    "snapshot listed",
  );
  await ctx.call(
    "snapshots-and-migrator",
    "show-snapshot",
    "GET",
    `/snapshots/${snap.id}`,
    {
      expectedStatus: 200,
    },
  );
  assertions += 2;

  let preRestoreCursor = "";
  const preStream = await openSseStream(
    ctx.state.baseUrl,
    `/profiles/${profile}/patches`,
    ctx.sessionCredential,
    { "x-todo-client": "cli" },
  );
  try {
    const boot = await preStream.nextEvent("bootstrap");
    preRestoreCursor = boot.target.id ?? "";
    assertCheck(preRestoreCursor.length > 0, "pre-restore cursor captured");
    assertions += 1;
  } finally {
    await preStream.close();
  }

  const taskZ = (
    await ctx.call(
      "snapshots-and-migrator",
      "create-ephemeral-task-z",
      "POST",
      `/profiles/${profile}/tasks`,
      {
        payload: { title: "Post-snapshot ephemeral" },
        expectedStatus: 200,
      },
    )
  ).body as { readonly id: string };

  await ctx.call(
    "snapshots-and-migrator",
    "confirm-task-z-exists",
    "GET",
    `/profiles/${profile}/tasks/${taskZ.id}`,
    { expectedStatus: 200 },
  );
  assertions += 1;

  const dryRestore = await ctx.call(
    "snapshots-and-migrator",
    "restore-dry-run",
    "POST",
    `/snapshots/${snap.id}/restore`,
    { payload: { dry_run: true }, expectedStatus: 200 },
  );
  const dryBody = dryRestore.body as {
    readonly dry_run: boolean;
    readonly seq_before: number;
    readonly seq_after: number;
  };
  assertCheck(
    dryBody.dry_run === true && dryBody.seq_before > dryBody.seq_after,
    "dry-run restore shows seq rollback",
  );
  await ctx.call(
    "snapshots-and-migrator",
    "task-z-survives-dry-run",
    "GET",
    `/profiles/${profile}/tasks/${taskZ.id}`,
    { expectedStatus: 200 },
  );
  assertions += 2;

  const realRestore = await ctx.call(
    "snapshots-and-migrator",
    "restore-real",
    "POST",
    `/snapshots/${snap.id}/restore`,
    { payload: { dry_run: false }, expectedStatus: 200 },
  );
  const restoreBody = realRestore.body as {
    readonly dry_run: boolean;
    readonly safety_snapshot: unknown;
    readonly generation: string;
  };
  assertCheck(
    restoreBody.dry_run === false &&
      restoreBody.safety_snapshot !== null &&
      restoreBody.generation !== "initial",
    "real restore creates safety snapshot and advances generation",
  );
  assertions += 1;

  await ctx.call(
    "snapshots-and-migrator",
    "task-z-gone-after-restore",
    "GET",
    `/profiles/${profile}/tasks/${taskZ.id}`,
    { expectedStatus: 404 },
  );
  assertions += 1;

  const postRestoreStream = await openSseStream(
    ctx.state.baseUrl,
    `/profiles/${profile}/patches`,
    ctx.sessionCredential,
    { "last-event-id": preRestoreCursor, "x-todo-client": "cli" },
  );
  let generationResetFrame: SseCapturedFrame;
  try {
    const ev = await postRestoreStream.nextEvent("reset");
    generationResetFrame = ev.target;
    assertCheck(
      (generationResetFrame.data as { readonly reason: string }).reason ===
        "generation_changed",
      "post-restore resume emits generation_changed reset",
    );
    assertions += 1;
  } finally {
    await postRestoreStream.close();
  }

  ctx.sseTrace = {
    ...(ctx.sseTrace ?? {}),
    restoreReset: {
      preRestoreCursor,
      generationResetFrame,
    },
  };

  const pruneDry = await ctx.call(
    "snapshots-and-migrator",
    "prune-dry-run",
    "POST",
    "/snapshots/prune",
    { payload: { dry_run: true }, expectedStatus: 200 },
  );
  assertCheck(
    (pruneDry.body as { readonly dry_run: boolean }).dry_run === true,
    "prune dry_run=true",
  );
  assertions += 1;

  const fixture = createSyntheticLegacyFixture();
  try {
    const runMigrate = (migrateArgs: readonly string[]) => {
      const cliHome = join(fixture.scratchRoot, "cli-home");
      const cliTmp = join(fixture.scratchRoot, "cli-tmp");
      mkdirSync(cliHome, { mode: 0o700, recursive: true });
      mkdirSync(cliTmp, { mode: 0o700, recursive: true });
      return spawnSync(
        "/usr/bin/sandbox-exec",
        [
          "-f",
          ctx.state.sandboxProfilePath,
          ctx.state.binaryPath,
          "migrate",
          ...migrateArgs,
        ],
        {
          cwd: fixture.scratchRoot,
          env: {
            PATH: process.env.PATH,
            HOME: cliHome, USERPROFILE: cliHome,
            TMPDIR: cliTmp,
          },
          encoding: "utf8",
          timeout: 30_000,
        },
      );
    };

    const dryMig = runMigrate([
      "--source",
      fixture.sourceDbPath,
      "--target",
      fixture.targetDbPath,
      "--dry-run",
      "--json",
    ]);
    assertCheck(
      dryMig.status === 0 && !existsSync(fixture.targetDbPath),
      `migrate --dry-run failed: exit=${String(dryMig.status)} stderr=${dryMig.stderr}`,
    );
    const dryReceipt = JSON.parse(dryMig.stdout) as {
      readonly mode: string;
      readonly source: { readonly unchanged: boolean };
      readonly target: { readonly schema_version: number };
    };
    assertCheck(
      dryReceipt.mode === "dry_run" &&
        dryReceipt.source.unchanged === true &&
        dryReceipt.target.schema_version === 10,
      "migrate dry-run receipt fields",
    );
    assertions += 2;

    const realMig = runMigrate([
      "--source",
      fixture.sourceDbPath,
      "--target",
      fixture.targetDbPath,
      "--json",
    ]);
    assertCheck(
      realMig.status === 0 && existsSync(fixture.targetDbPath),
      `migrate failed: exit=${String(realMig.status)} stderr=${realMig.stderr}`,
    );
    const realReceipt = JSON.parse(realMig.stdout) as {
      readonly mode: string;
      readonly source: { readonly unchanged: boolean };
      readonly target: { readonly schema_version: number };
      readonly auth: { readonly sessions_omitted: number };
      readonly baseline_snapshot: { readonly reason: string } | null;
      readonly verified: Record<string, boolean>;
    };
    assertCheck(
      realReceipt.mode === "migrate" &&
        realReceipt.source.unchanged === true &&
        realReceipt.target.schema_version === 10 &&
        realReceipt.auth.sessions_omitted === 1 &&
        realReceipt.baseline_snapshot?.reason === "post-migration" &&
        Object.values(realReceipt.verified).every(Boolean),
      "real migration receipt verified",
    );
    assertions += 2;

    const verifyOnly = runMigrate([
      "--source",
      fixture.sourceDbPath,
      "--target",
      fixture.targetDbPath,
      "--verify-only",
      "--json",
    ]);
    assertCheck(
      verifyOnly.status === 0,
      `migrate --verify-only failed: exit=${String(verifyOnly.status)} stderr=${verifyOnly.stderr}`,
    );
    const verifyReceipt = JSON.parse(verifyOnly.stdout) as {
      readonly mode: string;
      readonly source: { readonly unchanged: boolean };
    };
    assertCheck(
      verifyReceipt.mode === "verify_only" &&
        verifyReceipt.source.unchanged === true,
      "verify-only receipt verified",
    );
    assertions += 1;

    const repeatMig = runMigrate([
      "--source",
      fixture.sourceDbPath,
      "--target",
      fixture.targetDbPath,
    ]);
    assertCheck(
      repeatMig.status === 2,
      `repeat migrate expected exit 2, got ${String(repeatMig.status)}`,
    );
    assertions += 1;

    const receiptSecrets = new Set([
      fixture.ownerPassphrase,
      fixture.activeTokenSecret,
      fixture.omittedSessionSecret,
    ]);
    const serialized = JSON.stringify({
      dryReceipt,
      realReceipt,
      verifyReceipt,
    });
    assertNoLeakedSecret(serialized, receiptSecrets);

    ctx.migratorReceipt = {
      syntheticFixtureOnly: true,
      zeroSecretLeakVerified: true,
      dryRun: dryReceipt,
      migrate: realReceipt,
      verifyOnly: verifyReceipt,
      repeatRefusalExitCode: repeatMig.status,
    };
    assertions += 1;
  } finally {
    fixture.cleanup();
  }

  return {
    feature: "snapshots-and-migrator",
    ok: true,
    assertions,
    durationMs: Date.now() - started,
    detail: { snapshotId: snap.id, restoredGeneration: restoreBody.generation },
  };
}

function readSqliteReadback(dbPath: string): Record<string, unknown> {
  const db = new Database(dbPath, { readonly: true });
  try {
    const userVersion = db
      .query<{ user_version: number }, []>("PRAGMA user_version")
      .get()?.user_version;
    const applicationId = db
      .query<{ application_id: number }, []>("PRAGMA application_id")
      .get()?.application_id;
    const journalMode = db
      .query<{ journal_mode: string }, []>("PRAGMA journal_mode")
      .get()?.journal_mode;
    const countOf = (table: string) =>
      db
        .query<{ count: number }, []>(`SELECT COUNT(*) AS count FROM ${table}`)
        .get()?.count ?? 0;
    const snapshotsDir = join(dirname(dbPath), "snapshots");
    const snapshotManifestCount = existsSync(snapshotsDir)
      ? readdirSync(snapshotsDir).filter((name) => name.endsWith(".json"))
          .length
      : 0;

    return {
      capturedAt: new Date().toISOString(),
      dbPath,
      pragmas: {
        user_version: userVersion ?? null,
        application_id: applicationId ?? null,
        journal_mode: journalMode ?? null,
      },
      counts: {
        profiles: countOf("profiles"),
        op_log: countOf("op_log"),
        tasks: countOf("tasks"),
        task_dependencies: countOf("task_dependencies"),
        task_history: countOf("task_history"),
        purged_tasks: countOf("purged_tasks"),
        snapshot_manifests: snapshotManifestCount,
      },
    };
  } finally {
    db.close();
  }
}

export async function driveInstance(
  statePath: string,
  selection: "all" | FeatureName,
): Promise<DriveSummary> {
  const state = loadState(statePath);
  const auth = loadAuth(state);
  const ctx = new DriveContext(state, auth.passphrase, auth.sessionCredential);

  const selected: readonly FeatureName[] =
    selection === "all" ? FEATURE_NAMES : [selection];

  const runners: Record<
    FeatureName,
    (c: DriveContext) => Promise<FeatureOutcome>
  > = {
    "health-and-auth": runHealthAndAuth,
    "tasks-and-occ": runTasksAndOcc,
    "dependencies-and-sse": runDependenciesAndSse,
    "snapshots-and-migrator": runSnapshotsAndMigrator,
  };

  const outcomes: FeatureOutcome[] = [];
  for (const feature of selected) {
    outcomes.push(await runners[feature](ctx));
  }

  mkdirSync(state.evidenceDir, { recursive: true });
  const httpTranscriptPath = join(state.evidenceDir, "http-transcript.json");
  const transcriptJson = `${JSON.stringify(ctx.transcript, null, 2)}\n`;
  assertNoLeakedSecret(transcriptJson, ctx.secrets);
  writeFileSync(httpTranscriptPath, transcriptJson, { mode: 0o600 });

  let sseTracePath: string | null = null;
  if (ctx.sseTrace !== null) {
    sseTracePath = join(state.evidenceDir, "sse-trace.json");
    const sseJson = `${JSON.stringify(redactUnknown(ctx.sseTrace, ctx.secrets), null, 2)}\n`;
    assertNoLeakedSecret(sseJson, ctx.secrets);
    writeFileSync(sseTracePath, sseJson, { mode: 0o600 });
  }

  let migratorReceiptPath: string | null = null;
  if (ctx.migratorReceipt !== null) {
    migratorReceiptPath = join(state.evidenceDir, "migrator-receipt.json");
    const migJson = `${JSON.stringify(ctx.migratorReceipt, null, 2)}\n`;
    assertNoLeakedSecret(migJson, ctx.secrets);
    writeFileSync(migratorReceiptPath, migJson, { mode: 0o600 });
  }

  const sqliteReadbackPath = join(state.evidenceDir, "sqlite-readback.json");
  writeFileSync(
    sqliteReadbackPath,
    `${JSON.stringify(readSqliteReadback(state.dbPath), null, 2)}\n`,
    { mode: 0o600 },
  );

  const summary: DriveSummary = {
    ok: outcomes.every((o) => o.ok),
    runId: state.runId,
    completedAt: new Date().toISOString(),
    featureSelection: selection,
    features: outcomes,
    evidenceFiles: {
      httpTranscript: httpTranscriptPath,
      sseTrace: sseTracePath,
      migratorReceipt: migratorReceiptPath,
      sqliteReadback: sqliteReadbackPath,
    },
  };

  writeFileSync(
    join(state.evidenceDir, "drive-summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
    { mode: 0o600 },
  );

  return summary;
}
