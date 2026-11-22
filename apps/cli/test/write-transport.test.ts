import { expect, it } from "@effect/vitest";
import { edited } from "../../../packages/contract/test/fixture/data.ts";
import { trace, transportCalls } from "./transport-calls.ts";
import { transportPeer } from "./transport-peer.ts";

it.each([
  ["DELETE", "/profiles/work/tasks/task-1?from_version=2&dry_run=true", ""],
  [
    "PATCH",
    "/profiles/work/tasks/task-1",
    { from_version: 2, changes: { title: "inert" } },
  ],
  ["POST", "/profiles/work/tasks", { title: "inert" }],
  ["PUT", "/fixture", { marker: "inert", from_version: 2 }],
] as const)(
  "sends %s once on a fresh connection on a lost reply or HTTP 421",
  async (method, path, body) => {
    let failure: "close" | { status: 421 } = "close";
    const peer = await transportPeer((request) =>
      request.request === trace.request_id ? failure : edited,
    );
    try {
      const calls = transportCalls(peer.origin);
      await expect(calls.GET()).resolves.toMatchObject({
        title: "Edited Task",
      });
      await expect(calls.HEAD()).resolves.toBe(200);
      await expect(calls[method]({ trace })).rejects.toMatchObject({
        code: "write_outcome_unknown",
        exitCode: 1,
      });
      failure = { status: 421 };
      await expect(calls[method]({ trace })).rejects.toMatchObject({
        code: "write_outcome_unknown",
        exitCode: 1,
      });
      await expect(calls[method]()).resolves.toMatchObject({
        title: "Edited Task",
        version: 2,
      });
      expect(
        peer.requests.map((request) => [request.method, request.socket]),
      ).toEqual([
        ["GET", 1],
        ["HEAD", 1],
        [method, 2],
        [method, 3],
        [method, 4],
      ]);
      const writes = peer.requests.slice(2);
      for (const write of writes) {
        expect(write.path).toBe(path);
        expect(write.body === "" ? "" : JSON.parse(write.body)).toEqual(body);
        expect(write.authorization).toBe("Bearer fixture-only");
        expect(write.cookie).toBeUndefined();
      }
      expect(writes[0]?.trace).toBe("8fe81381-9f36-4908-a30b-0dea24f68efc");
      expect(writes[0]?.request).toBe("080fdd26-9bd1-4b60-88a8-a23f190cd070");
    } finally {
      await peer.close();
    }
  },
);

it("does not replay an explicitly fresh GET and still pools ordinary reads", async () => {
  const peer = await transportPeer((request) =>
    request.request === trace.request_id ? "close" : edited,
  );
  try {
    const calls = transportCalls(peer.origin);
    await expect(calls.GET()).resolves.toMatchObject({ title: "Edited Task" });
    await expect(
      calls.GET({ trace, freshConnection: true }),
    ).rejects.toMatchObject({
      code: "server_required",
      exitCode: 1,
    });
    await expect(calls.GET()).resolves.toMatchObject({ title: "Edited Task" });
    expect(peer.requests.map(({ method, socket }) => [method, socket])).toEqual(
      [
        ["GET", 1],
        ["GET", 2],
        ["GET", 1],
      ],
    );
  } finally {
    await peer.close();
  }
});
