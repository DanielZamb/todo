import assert from "node:assert/strict";
import { request as nodeRequest } from "node:http";
import {
  CONTRACT_ID,
  Health,
  IssuedCredential,
  TaskWrite,
} from "@todo/contract";
import { Schema } from "effect";

const decodeTask = Schema.decodeUnknownSync(TaskWrite);
const decodeIssued = Schema.decodeUnknownSync(IssuedCredential);

export function caller(port: number) {
  let owner: string | undefined;
  async function call(
    method: string,
    path: string,
    status: number | readonly number[],
    options: {
      payload?: unknown;
      authorization?: string | null;
      headers?: Record<string, string>;
    } = {},
  ) {
    const credential =
      options.authorization === undefined ? owner : options.authorization;
    const payload =
      options.payload === undefined
        ? undefined
        : JSON.stringify(options.payload);
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: {
        ...(credential ? { authorization: `Bearer ${credential}` } : {}),
        ...(payload === undefined
          ? {}
          : { "content-type": "application/json" }),
        ...options.headers,
      },
      ...(payload === undefined ? {} : { body: payload }),
      signal: AbortSignal.timeout(6000),
    });
    if (typeof status === "number")
      assert.equal(response.status, status, `${method} ${path} status`);
    else
      assert.ok(
        status.includes(response.status),
        `${method} ${path} status ${response.status}`,
      );
    assert.equal(
      response.headers.get("x-todo-contract-major"),
      "1",
      `${method} ${path} major`,
    );
    const content = await response.text();
    const body: unknown = content ? JSON.parse(content) : null;
    return {
      body,
      content,
      headers: response.headers,
      status: response.status,
    };
  }

  async function login(passphrase: string) {
    const { body } = await call("POST", "/auth/sessions", 200, {
      payload: { passphrase },
      authorization: null,
    });
    owner = issuedCredential(body).credential;
    return owner;
  }

  async function token(
    name: string,
    profile: string | null,
    scope: "read-only" | "read-write",
    expires_at?: string,
  ) {
    const { body } = await call("POST", "/auth/tokens", 200, {
      payload: {
        name,
        profile,
        scope,
        ...(expires_at === undefined ? {} : { expires_at }),
      },
    });
    return issuedCredential(body);
  }

  async function write(method: string, path: string, payload?: unknown) {
    return decodeTask(
      (await call(method, path, 200, payload === undefined ? {} : { payload }))
        .body,
    );
  }

  return {
    call,
    login,
    token,
    write,
    async health(build: string) {
      const { body, headers } = await call("GET", "/health", 200);
      const { host_id, ...rest } = Schema.decodeUnknownSync(Health)(body);
      assert.match(host_id ?? "", /^[0-9a-f-]{36}$/u);
      assert.deepEqual(rest, {
        service: "todo-server",
        contract: CONTRACT_ID,
        contract_major: 1,
        build,
      });
      assert.equal(headers.has("server-timing"), false);
    },
  };
}

function issuedCredential(body: unknown) {
  try {
    return decodeIssued(body);
  } catch {
    throw new Error("Issued credential failed the generated schema");
  }
}

export function largeRequest(
  port: number,
  bytes: number,
  framing: "fixed" | "chunked" | "headers-only" | "fixed-prefix",
  { waitForReplyAfter }: { waitForReplyAfter?: number } = {},
) {
  const chunked = framing === "chunked";
  const first = '{"passphrase":"inert-wrong-value"}';
  const padding = Buffer.alloc(128 * 1024, 32);
  return new Promise<{
    status: number | undefined;
    major: string | string[] | undefined;
    bytes: number;
  }>((resolve, reject) => {
    let replied = false;
    const request = nodeRequest(
      {
        host: "127.0.0.1",
        port,
        method: "POST",
        path: "/auth/sessions",
        headers: {
          "content-type": "application/json",
          ...(chunked
            ? { "transfer-encoding": "chunked" }
            : { "content-length": bytes }),
        },
        agent: false,
        timeout: framing === "headers-only" ? 1500 : 6000,
      },
      (response) => {
        replied = true;
        let bytes = 0;
        response.on("data", (part: Buffer) => {
          bytes += part.length;
        });
        response.once("error", reject);
        response.once("end", () => {
          resolve({
            status: response.statusCode,
            major: response.headers["x-todo-contract-major"],
            bytes,
          });
          request.destroy();
        });
      },
    );
    request.once("error", (cause) =>
      reject(
        new Error(`Request with ${bytes} bytes (${framing}) failed`, { cause }),
      ),
    );
    request.once("timeout", () =>
      request.destroy(new Error("Large request timed out")),
    );
    if (framing === "headers-only") {
      request.flushHeaders();
      return;
    }
    request.write(first);
    if (framing === "fixed-prefix") return;
    let remaining = (waitForReplyAfter ?? bytes) - first.length;
    function write() {
      while (!replied && remaining > 0) {
        const next = Math.min(remaining, padding.length);
        remaining -= next;
        if (!request.write(padding.subarray(0, next))) {
          request.once("drain", write);
          return;
        }
      }
      if (!replied && waitForReplyAfter === undefined) request.end();
    }
    write();
  });
}
