import assert from "node:assert/strict";
import { FORBIDDEN_M69_PORTS } from "./driver.ts";

export type M69SeededFixtures = {
  readonly defaultProfileId: string;
  readonly secondaryProfileId: string | undefined;
  readonly primaryTaskId: string;
  readonly secondTaskId: string;
};

function assertSafeLoopbackUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new Error(`M6-9 seed requires loopback host, got ${parsed.hostname}`);
  }
  const port = Number(parsed.port);
  if (!Number.isInteger(port) || port <= 0 || FORBIDDEN_M69_PORTS.has(port)) {
    throw new Error(`Refusing unsafe M6-9 seed port ${parsed.port}`);
  }
  return parsed;
}

async function postJson(
  url: string,
  credential: string | undefined,
  body: unknown,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(credential ? { authorization: `Bearer ${credential}` } : {}),
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`POST ${url} failed (${response.status}): ${detail}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

function readTaskIdentity(reply: Record<string, unknown>): {
  readonly id: string;
  readonly version: number;
} {
  const inner =
    typeof reply.task === "object" && reply.task !== null
      ? (reply.task as Record<string, unknown>)
      : reply;
  const id = typeof inner.id === "string" ? inner.id : "";
  const version = typeof inner.version === "number" ? inner.version : 1;
  return { id, version };
}

/**
 * Seeds isolated Wave 2 fixture data (Tasks, Markdown link Attachment, and Snapshot)
 * through public HTTP contract routes once provisioned Profiles exist.
 */
export async function seedM69Fixtures({
  baseUrl,
  passphrase,
  primaryTaskTitle,
  secondaryProfileName,
  signal,
}: {
  readonly baseUrl: string;
  readonly passphrase: string;
  readonly primaryTaskTitle: string;
  readonly secondaryProfileName: string;
  readonly signal: AbortSignal;
}): Promise<M69SeededFixtures> {
  const root = assertSafeLoopbackUrl(baseUrl).origin;

  const sessionReply = await postJson(
    `${root}/auth/sessions`,
    undefined,
    { passphrase },
    signal,
  );
  const credential =
    typeof sessionReply.credential === "string" ? sessionReply.credential : "";
  assert.ok(
    credential.length > 0,
    "Expected owner credential from /auth/sessions",
  );

  const profilesRes = await fetch(`${root}/profiles`, {
    headers: { authorization: `Bearer ${credential}` },
    signal,
  });
  assert.equal(profilesRes.status, 200);
  const profiles = (await profilesRes.json()) as ReadonlyArray<{
    readonly id: string;
    readonly name: string;
  }>;
  const defaultProfileId = profiles[0]?.id ?? "default";
  const secondaryProfileId = profiles.find(
    (profile) => profile.name === secondaryProfileName,
  )?.id;

  const created1 = readTaskIdentity(
    await postJson(
      `${root}/profiles/${encodeURIComponent(defaultProfileId)}/tasks`,
      credential,
      { title: primaryTaskTitle, priority: "P2", energy: 3, estimate_min: 30 },
      signal,
    ),
  );
  const created2 = readTaskIdentity(
    await postJson(
      `${root}/profiles/${encodeURIComponent(defaultProfileId)}/tasks`,
      credential,
      { title: "M69 Secondary Batch Task", priority: "P3", energy: 2 },
      signal,
    ),
  );
  assert.ok(created1.id.length > 0 && created2.id.length > 0);

  await postJson(
    `${root}/profiles/${encodeURIComponent(defaultProfileId)}/tasks/${encodeURIComponent(created1.id)}/attachments`,
    credential,
    {
      name: "notes.md",
      from_version: created1.version,
      location: { kind: "link", url: "https://example.com/notes.md" },
      label: "Markdown Ref",
    },
    signal,
  );

  await postJson(
    `${root}/snapshots`,
    credential,
    { reason: "m69-seed" },
    signal,
  );

  return {
    defaultProfileId,
    secondaryProfileId,
    primaryTaskId: created1.id,
    secondTaskId: created2.id,
  };
}
