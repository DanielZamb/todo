import { expect, it } from "@effect/vitest";
import { exitStatus } from "@todo/contract";
import { ProfileId, TaskId, Version } from "@todo/domain";
import { createHttp } from "../src/http.ts";
import { createClient, type HttpHost, HttpRefusal } from "../src/index.ts";

const origin = "http://fixture.invalid";
const work = ProfileId.make("work");
const home = ProfileId.make("home");
const encoded = ProfileId.make("planning/Review + South");
const encodedPath = "/profiles/planning%2FReview%20%2B%20South";
const task = TaskId.make("task-1");

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "X-Todo-Contract-Major": "1" },
  });
}

function deletionReport(profile: ProfileId, dryRun: boolean) {
  return {
    operation_position: { generation: "gen-1", seq: 4 },
    generated_at: "2030-01-01T00:00:00.000Z",
    profile: {
      id: profile,
      name: String(profile),
      created_at: "2030-01-01T00:00:00.000Z",
      updated_at: "2030-01-01T00:00:00.000Z",
    },
    dry_run: dryRun,
    tasks_affected: 2,
    sessions_revoked: 0 as const,
    access_tokens_revoked: 1,
  };
}

function createExchange(http: HttpHost) {
  const controller = new AbortController();
  const transport = createHttp({ baseUrl: origin, http });
  return (
    url: string,
    method: string,
    identity: {
      readonly credential: string | null;
      readonly profile: ProfileId | null;
    },
  ) =>
    transport.exchange(
      new Request(url, { method }),
      identity,
      {
        signal: controller.signal,
        assertCurrent: () => controller.signal.throwIfAborted(),
      },
      {},
    );
}

it("permits authenticated unscoped DELETE /profiles/:profile through HttpApiClient and decodes reports and refusals", async () => {
  const seen: Array<{
    method: string;
    url: string;
    auth: string | null;
    body: unknown;
  }> = [];
  let mode: "ok" | "not_found" | "not_empty" | "forbidden" = "ok";
  const client = createClient({
    baseUrl: origin,
    http: async (request) => {
      const url = new URL(request.url);
      const body = request.method === "GET" ? null : await request.json();
      seen.push({
        method: request.method,
        url: url.pathname,
        auth: request.headers.get("authorization"),
        body,
      });
      if (mode === "not_found") {
        return json(
          {
            ...exitStatus(3),
            generated_at: "2030-01-01T00:00:00.000Z",
            code: "not_found",
            message: "Profile not found",
          },
          404,
        );
      }
      if (mode === "not_empty") {
        return json(
          {
            ...exitStatus(2),
            generated_at: "2030-01-01T00:00:00.000Z",
            code: "profile_not_empty",
            message: "Profile has 2 visible Tasks",
            details: { visible_task_count: 2 },
          },
          422,
        );
      }
      if (mode === "forbidden") {
        return json(
          { _tag: "Forbidden", message: "owner_required", ...exitStatus(3) },
          403,
        );
      }
      if (url.pathname === "/profiles") return json([]);
      const dryRun = Boolean((body as { dry_run: boolean }).dry_run);
      return json(
        deletionReport(
          decodeURIComponent(
            url.pathname.slice("/profiles/".length),
          ) as ProfileId,
          dryRun,
        ),
      );
    },
  });

  const admin = client.setScope({ credential: "ses_owner", profile: null });
  await expect(
    admin.request((api) => api.reads.profiles({ query: {} })),
  ).resolves.toEqual([]);

  const preview = await admin.request((api) =>
    api.reads.deleteProfile({
      params: { profile: work },
      payload: { with_tasks: false, dry_run: true },
    }),
  );
  expect(preview.dry_run).toBe(true);

  const removed = await admin.request((api) =>
    api.reads.deleteProfile({
      params: { profile: encoded },
      payload: { with_tasks: true, dry_run: false },
    }),
  );
  expect(removed.profile.id).toBe(encoded);

  for (const [nextMode, status, key] of [
    ["not_found", 404, "not_found"],
    ["not_empty", 422, "profile_not_empty"],
    ["forbidden", 403, "owner_required"],
  ] as const) {
    mode = nextMode;
    await expect(
      admin.request((api) =>
        api.reads.deleteProfile({
          params: { profile: work },
          payload: { with_tasks: false, dry_run: true },
        }),
      ),
    ).rejects.toSatisfy(
      (err) =>
        err instanceof HttpRefusal &&
        err.status === status &&
        JSON.stringify(err.body).includes(key),
    );
  }

  mode = "ok";
  const sameProfile = client.setScope({
    credential: "ses_owner",
    profile: encoded,
  });
  await expect(
    sameProfile.request((api) =>
      api.reads.deleteProfile({
        params: { profile: encoded },
        payload: { with_tasks: false, dry_run: true },
      }),
    ),
  ).resolves.toMatchObject({ profile: { id: encoded }, dry_run: true });

  expect(seen).toEqual([
    { method: "GET", url: "/profiles", auth: "Bearer ses_owner", body: null },
    {
      method: "DELETE",
      url: "/profiles/work",
      auth: "Bearer ses_owner",
      body: { with_tasks: false, dry_run: true },
    },
    {
      method: "DELETE",
      url: encodedPath,
      auth: "Bearer ses_owner",
      body: { with_tasks: true, dry_run: false },
    },
    {
      method: "DELETE",
      url: "/profiles/work",
      auth: "Bearer ses_owner",
      body: { with_tasks: false, dry_run: true },
    },
    {
      method: "DELETE",
      url: "/profiles/work",
      auth: "Bearer ses_owner",
      body: { with_tasks: false, dry_run: true },
    },
    {
      method: "DELETE",
      url: "/profiles/work",
      auth: "Bearer ses_owner",
      body: { with_tasks: false, dry_run: true },
    },
    {
      method: "DELETE",
      url: encodedPath,
      auth: "Bearer ses_owner",
      body: { with_tasks: false, dry_run: true },
    },
  ]);
});

it("refuses trailing slashes, non-DELETE verbs, subresources, cross-profile deletes, unauthenticated deletes, malformed escapes, and foreign origins before sending", async () => {
  let dispatches = 0;
  const countHost: HttpHost = async () => {
    dispatches += 1;
    return json({});
  };
  const client = createClient({ baseUrl: origin, http: countHost });
  const exchange = createExchange(countHost);

  const unscoped = client.setScope({ credential: "ses_owner", profile: null });
  await expect(
    unscoped.request((api) =>
      api.tasks.delete({
        params: { profile: work, task },
        query: { from_version: Version.make(1), dry_run: true },
      }),
    ),
  ).rejects.toMatchObject({ code: "invalid_args" });
  await expect(
    unscoped.request((api) =>
      api.tasks.show({ params: { profile: work, task } }),
    ),
  ).rejects.toMatchObject({ code: "invalid_args" });

  const scopedWork = client.setScope({
    credential: "ses_owner",
    profile: work,
  });
  await expect(
    scopedWork.request((api) =>
      api.reads.deleteProfile({
        params: { profile: home },
        payload: { with_tasks: false, dry_run: true },
      }),
    ),
  ).rejects.toMatchObject({ code: "invalid_args" });

  const unauth = client.setScope({ credential: null, profile: null });
  await expect(
    unauth.request((api) =>
      api.reads.deleteProfile({
        params: { profile: work },
        payload: { with_tasks: false, dry_run: true },
      }),
    ),
  ).rejects.toMatchObject({ code: "invalid_args" });

  for (const method of ["GET", "POST", "PATCH", "PUT", "HEAD"] as const) {
    await expect(
      exchange(`${origin}/profiles/work`, method, {
        credential: "ses_owner",
        profile: null,
      }),
    ).rejects.toMatchObject({ code: "invalid_args" });
  }

  for (const [url, cred] of [
    [`${origin}/profiles/work/`, "ses_owner"],
    [`${origin}/profiles/work/tasks/task-1`, "ses_owner"],
    [`${origin}/profiles/%E0%A4%A`, "ses_owner"],
    ["http://other.invalid/profiles/work", "ses_owner"],
    [`${origin}/profiles/work`, null],
  ] as const) {
    await expect(
      exchange(url, "DELETE", { credential: cred, profile: null }),
    ).rejects.toMatchObject({ code: "invalid_args" });
  }

  expect(dispatches).toBe(0);
});
