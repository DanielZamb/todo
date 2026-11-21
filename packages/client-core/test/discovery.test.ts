import { expect, it } from "@effect/vitest";
import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  ProvisioningRequest,
} from "@todo/contract/provisioning";
import {
  createLocalClient,
  RequestNotSent,
  serverRequired,
} from "../src/index.ts";

const build = "0123456789abcdef0123456789abcdef01234567";
const fingerprint =
  "f58c97ab04abb6a89cbcd0c47a3c41940265b37ad424df754ce2173a700312a0";
const endpoint = {
  kind: "endpoint",
  port: 59382,
  build,
  contract_major: 1,
} as const;
const health = {
  service: "todo-server",
  contract: fingerprint,
  build,
  contract_major: 1,
};
const databasePath = "/fixture/private/port-zero";
const reply = (value: unknown = health, major = "1") =>
  Response.json(value, { headers: { "X-Todo-Contract-Major": major } });

it("checks the endpoint major before any HTTP request or launcher call", async () => {
  let requests = 0;
  let starts = 0;
  const local = createLocalClient({
    databasePath,
    platform: "macos",
    async exchange({ socketPath, frame }) {
      expect(socketPath).toBe("/fixture/private/port-zero.sock");
      expect(decodeProvisioningFrame(ProvisioningRequest, frame)).toEqual({
        kind: "endpoint",
      });
      return encodeProvisioningFrame({ ...endpoint, contract_major: 9 });
    },
    async http() {
      requests++;
      return reply();
    },
  });
  await expect(
    local.connect({
      async start() {
        starts++;
        throw new Error("Unexpected start");
      },
    }),
  ).rejects.toMatchObject({
    code: "incompatible_contract",
    exitCode: 1,
    message:
      "Todo contract major mismatch: client expects 1, server reports 9.",
  });
  expect(requests).toBe(0);
  expect(starts).toBe(0);
});

it.each([
  [
    "build",
    { ...health, build: "dev" },
    "1",
    "invalid_response",
    "Todo server build mismatch: endpoint reports 0123456789abcdef0123456789abcdef01234567, /health reports dev.",
  ],
  [
    "body major",
    { ...health, contract_major: 6 },
    "1",
    "incompatible_contract",
    "Todo contract major mismatch: client expects 1, server reports 6.",
  ],
  [
    "header major",
    health,
    "6",
    "incompatible_contract",
    "Todo contract major mismatch: client expects 1, server reports 6.",
  ],
] as const)(
  "refuses a 200 health response with a different %s",
  async (_field, body, header, code, message) => {
    const local = createLocalClient({
      databasePath,
      platform: "macos",
      exchange: async () => encodeProvisioningFrame(endpoint),
      http: async (request) => {
        expect(request.url).toBe("http://127.0.0.1:59382/health");
        return reply(body, header);
      },
    });
    await expect(local.connect()).rejects.toMatchObject({ code, message });
  },
);

it("starts once, waits for the endpoint, and a fresh client finds it again", async () => {
  let started = false;
  let reads = 0;
  const calls: string[] = [];
  const fresh = () =>
    createLocalClient({
      databasePath,
      platform: "macos",
      async exchange({ frame }) {
        const request = decodeProvisioningFrame(ProvisioningRequest, frame);
        calls.push(request.kind);
        if (++reads < 3) throw new RequestNotSent();
        return encodeProvisioningFrame(endpoint);
      },
      async http(request) {
        expect(request.url).toBe("http://127.0.0.1:59382/health");
        calls.push("health");
        return reply();
      },
    });
  const first = await fresh().connect({
    async start() {
      expect(started).toBe(false);
      started = true;
      calls.push("start");
      return { exited: new Promise(() => {}) };
    },
  });
  const second = await fresh().connect();
  expect(first.health).toEqual({
    service: "todo-server",
    contract:
      "f58c97ab04abb6a89cbcd0c47a3c41940265b37ad424df754ce2173a700312a0",
    build: "0123456789abcdef0123456789abcdef01234567",
    contract_major: 1,
  });
  expect(second.endpoint).toEqual({
    kind: "endpoint",
    port: 59382,
    build: "0123456789abcdef0123456789abcdef01234567",
    contract_major: 1,
  });
  expect(calls).toEqual([
    "endpoint",
    "start",
    "endpoint",
    "endpoint",
    "health",
    "endpoint",
    "health",
  ]);
});

it("preserves the launch diagnostic when the process exits before readiness", async () => {
  const local = createLocalClient({
    databasePath,
    platform: "macos",
    exchange: async () => {
      throw new RequestNotSent();
    },
  });
  await expect(
    local.connect({
      start: async () => ({
        exited: Promise.resolve(
          serverRequired(
            "The server could not acquire the database owner lock.",
          ),
        ),
      }),
    }),
  ).rejects.toMatchObject({
    code: "server_required",
    exitCode: 1,
    message: "The server could not acquire the database owner lock.",
  });
});

it("does not start another server after a malformed endpoint reply", async () => {
  let starts = 0;
  const local = createLocalClient({
    databasePath,
    platform: "macos",
    exchange: async () =>
      encodeProvisioningFrame({ kind: "refused", code: "busy" }),
  });
  await expect(
    local.connect({
      async start() {
        starts++;
        throw new Error("Unexpected start");
      },
    }),
  ).rejects.toMatchObject({ code: "invalid_response" });
  expect(starts).toBe(0);
});
