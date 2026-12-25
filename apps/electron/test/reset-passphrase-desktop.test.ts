import { EventEmitter } from "node:events";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "@effect/vitest";
import {
  ClientFailure,
  RequestNotSent,
  type SocketExchange,
} from "@todo/client-core";
import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  type ProvisioningReply,
  ProvisioningRequest,
} from "@todo/contract/provisioning";
import { withScratch } from "../../../harness/src/scratch.ts";
import { assetPolicy } from "../desktop/asset-policy.ts";
import { channels } from "../desktop/bridge.ts";
import { memoryCredentials } from "../desktop/credentials.ts";
import {
  desktopTransport,
  mapResetPassphraseFailure,
} from "../desktop/endpoint.ts";
import { installBridge } from "../desktop/ipc.ts";
import { validateResetPassphraseInput } from "../desktop/ipc-inputs.ts";
import {
  MAX_ACCOUNT_PASSWORD_BYTES,
  makeVerifyMacPassword,
  type VerifierChild,
} from "../desktop/macos-password.ts";

class FakeChild implements VerifierChild {
  private readonly emitter = new EventEmitter();
  readonly pid?: number | undefined;
  readonly writes: string[] = [];
  readonly kills: Array<"SIGKILL"> = [];
  readonly stdin = {
    end: (chunk: string) => {
      this.writes.push(chunk);
    },
    on: (_event: "error", _listener: () => void) => {},
  };
  constructor(pid?: number) {
    this.pid = pid;
  }
  once(
    event: "error" | "close",
    listener:
      | (() => void)
      | ((code: number | null, signal: NodeJS.Signals | null) => void),
  ): void {
    this.emitter.once(event, listener);
  }
  emit(event: "error" | "close", ...args: unknown[]): void {
    this.emitter.emit(event, ...args);
  }
  kill(signal: "SIGKILL") {
    this.kills.push(signal);
  }
}

describe("macOS password verifier", () => {
  it("refuses non-darwin, empty, newline, NUL, oversize, or aborted requests without spawning", async () => {
    const spawn = vi.fn();
    const nonDarwin = makeVerifyMacPassword({
      platform: "linux",
      userInfo: () => ({ username: "alice" }),
      spawn,
    });
    expect(await nonDarwin("hunter2")).toBe(false);
    expect(spawn).not.toHaveBeenCalled();

    const darwin = makeVerifyMacPassword({
      platform: "darwin",
      userInfo: () => ({ username: "alice" }),
      spawn,
    });
    expect(await darwin("")).toBe(false);
    expect(await darwin("bad\npass")).toBe(false);
    expect(await darwin("bad\0pass")).toBe(false);
    expect(await darwin("x".repeat(MAX_ACCOUNT_PASSWORD_BYTES + 1))).toBe(
      false,
    );
    const ac = new AbortController();
    ac.abort();
    expect(await darwin("valid-pw", ac.signal)).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("spawns /usr/bin/dscl detached with pipe stdin, never putting secrets in argv", async () => {
    const child = new FakeChild(4242);
    const seenCalls: Array<{
      command: string;
      args: readonly string[];
      options: unknown;
    }> = [];
    const verify = makeVerifyMacPassword({
      platform: "darwin",
      userInfo: () => ({ username: "alice" }),
      spawn: (command, args, options) => {
        seenCalls.push({ command, args, options });
        queueMicrotask(() => child.emit("close", 0, null));
        return child;
      },
    });
    const secret = "mac-login-secret-!@#";
    const ok = await verify(secret);
    expect(ok).toBe(true);
    expect(seenCalls).toEqual([
      {
        command: "/usr/bin/dscl",
        args: [".", "-authonly", "alice"],
        options: { detached: true, stdio: ["pipe", "ignore", "ignore"] },
      },
    ]);
    expect(JSON.stringify(seenCalls)).not.toContain(secret);
    expect(child.writes).toEqual([`${secret}\n`]);
  });

  it("returns false on non-zero exit, signal exit, spawn error, timeout, and abort", async () => {
    const badExit = new FakeChild();
    const verifyBadExit = makeVerifyMacPassword({
      platform: "darwin",
      userInfo: () => ({ username: "alice" }),
      spawn: () => {
        queueMicrotask(() => badExit.emit("close", 1, null));
        return badExit;
      },
    });
    expect(await verifyBadExit("wrong-pass")).toBe(false);

    const signaled = new FakeChild();
    const verifySignaled = makeVerifyMacPassword({
      platform: "darwin",
      userInfo: () => ({ username: "alice" }),
      spawn: () => {
        queueMicrotask(() => signaled.emit("close", 0, "SIGTERM"));
        return signaled;
      },
    });
    expect(await verifySignaled("any-pass")).toBe(false);

    const errored = new FakeChild();
    const verifyError = makeVerifyMacPassword({
      platform: "darwin",
      userInfo: () => ({ username: "alice" }),
      spawn: () => {
        queueMicrotask(() => errored.emit("error"));
        return errored;
      },
    });
    expect(await verifyError("any-pass")).toBe(false);

    const timedOut = new FakeChild(777);
    const killedPids: Array<[number, NodeJS.Signals]> = [];
    const verifyTimeout = makeVerifyMacPassword({
      platform: "darwin",
      userInfo: () => ({ username: "alice" }),
      timeoutMs: 10,
      killProcess: (pid, sig) => killedPids.push([pid, sig]),
      spawn: () => timedOut,
    });
    expect(await verifyTimeout("slow-pass")).toBe(false);
    expect(killedPids).toEqual([[-777, "SIGKILL"]]);

    const abortedChild = new FakeChild();
    const ac = new AbortController();
    const verifyAborted = makeVerifyMacPassword({
      platform: "darwin",
      userInfo: () => ({ username: "alice" }),
      timeoutMs: 10_000,
      spawn: () => abortedChild,
    });
    const pending = verifyAborted("wait-pass", ac.signal);
    ac.abort();
    expect(await pending).toBe(false);
    expect(abortedChild.kills).toEqual(["SIGKILL"]);
  });
});

describe("reset-passphrase IPC validation, error mapping, and bridge wiring", () => {
  it("validates reset-passphrase IPC inputs without leaking secrets", () => {
    expect(validateResetPassphraseInput(null)).toMatchObject({
      ok: false,
      code: "invalid_request",
    });
    expect(validateResetPassphraseInput([])).toMatchObject({
      ok: false,
      code: "invalid_request",
    });
    expect(
      validateResetPassphraseInput({
        accountPassword: "",
        newPassphrase: "twelve-chars!",
      }),
    ).toMatchObject({ ok: false, code: "invalid_request" });
    expect(
      validateResetPassphraseInput({
        accountPassword: "pw\nline",
        newPassphrase: "twelve-chars!",
      }),
    ).toMatchObject({ ok: false, code: "invalid_request" });
    expect(
      validateResetPassphraseInput({
        accountPassword: "pw\0nul",
        newPassphrase: "twelve-chars!",
      }),
    ).toMatchObject({ ok: false, code: "invalid_request" });
    expect(
      validateResetPassphraseInput({
        accountPassword: "valid-pw",
        newPassphrase: "too-short",
      }),
    ).toMatchObject({ ok: false, code: "invalid_passphrase" });
    expect(
      validateResetPassphraseInput({
        accountPassword: "valid-pw",
        newPassphrase: "x".repeat(1025),
      }),
    ).toMatchObject({ ok: false, code: "invalid_passphrase" });
    expect(
      validateResetPassphraseInput({
        accountPassword: "valid-pw",
        newPassphrase: "valid-12\0chr!",
      }),
    ).toMatchObject({ ok: false, code: "invalid_passphrase" });

    expect(
      validateResetPassphraseInput({
        accountPassword: "valid-pw",
        newPassphrase: "twelve-chars",
      }),
    ).toEqual({
      ok: true,
      input: {
        accountPassword: "valid-pw",
        newPassphrase: "twelve-chars",
      },
    });
    expect(
      validateResetPassphraseInput({
        accountPassword: "valid-pw",
        newPassphrase: "y".repeat(1024),
      }),
    ).toEqual({
      ok: true,
      input: {
        accountPassword: "valid-pw",
        newPassphrase: "y".repeat(1024),
      },
    });
  });

  it("maps provisioning client failures to structured reset codes without reflecting secrets", () => {
    expect(
      mapResetPassphraseFailure(
        new ClientFailure(
          { code: "server_required", exitCode: 1 },
          "raw-secret-phrase",
        ),
      ),
    ).toMatchObject({ ok: false, code: "server_required" });
    expect(
      mapResetPassphraseFailure(
        new ClientFailure(
          { code: "write_outcome_unknown", exitCode: 1 },
          "raw-secret-phrase",
        ),
      ),
    ).toMatchObject({ ok: false, code: "write_outcome_unknown" });
    expect(
      mapResetPassphraseFailure(
        new ClientFailure(
          { code: "auth_required", exitCode: 3 },
          "raw-secret-phrase",
        ),
      ),
    ).toMatchObject({ ok: false, code: "owner_missing" });
    expect(
      mapResetPassphraseFailure(
        new ClientFailure(
          { code: "runtime", exitCode: 1 },
          "Another Todo provisioning request is in progress.",
        ),
      ),
    ).toMatchObject({ ok: false, code: "busy" });
    expect(
      mapResetPassphraseFailure(
        new ClientFailure(
          { code: "invalid_args", exitCode: 2 },
          "raw-secret-phrase",
        ),
      ),
    ).toMatchObject({ ok: false, code: "invalid_passphrase" });
    const generic = mapResetPassphraseFailure(new Error("raw-secret-phrase"));
    expect(generic).toMatchObject({ ok: false, code: "failed" });
    expect(generic.message).not.toContain("raw-secret-phrase");
  });

  it("drives desktopTransport.resetPassphrase over provisioning socket only after macOS auth", async () => {
    const requests: unknown[] = [];
    let replyMode: "ok" | "owner_missing" | "busy" | "offline" | "drop" = "ok";
    const exchange: SocketExchange = async ({ frame }) => {
      const req = decodeProvisioningFrame(ProvisioningRequest, frame);
      requests.push(req);
      if (replyMode === "offline") throw new RequestNotSent("server offline");
      if (replyMode === "drop") throw new Error("socket closed mid-reply");
      if (replyMode === "owner_missing") {
        return encodeProvisioningFrame({
          kind: "refused",
          code: "owner_missing",
        } satisfies typeof ProvisioningReply.Type);
      }
      if (replyMode === "busy") {
        return encodeProvisioningFrame({
          kind: "refused",
          code: "busy",
        } satisfies typeof ProvisioningReply.Type);
      }
      return encodeProvisioningFrame({
        kind: "passphrase_reset",
        sessions_revoked: 3,
      } satisfies typeof ProvisioningReply.Type);
    };

    const transport = desktopTransport("/tmp/scratch-todo.db", undefined, {
      exchange,
      verifyMacPassword: async (password) => password === "correct-login",
    });

    if (process.platform !== "darwin") {
      const elsewhere = desktopTransport("/tmp/scratch-todo.db", undefined, {
        exchange,
      });
      expect(
        await elsewhere.resetPassphrase(
          {
            accountPassword: "any-login",
            newPassphrase: "new-correct-passphrase",
          },
          new AbortController().signal,
        ),
      ).toMatchObject({
        ok: false,
        code: "failed",
        message: expect.stringContaining("only on macOS"),
      });
      expect(requests).toHaveLength(0);
    }

    const badAuth = await transport.resetPassphrase(
      {
        accountPassword: "wrong-login",
        newPassphrase: "new-correct-passphrase",
      },
      new AbortController().signal,
    );
    expect(badAuth).toMatchObject({ ok: false, code: "auth_failed" });
    expect(requests).toHaveLength(0);

    replyMode = "ok";
    const okRes = await transport.resetPassphrase(
      {
        accountPassword: "correct-login",
        newPassphrase: "new-correct-passphrase",
      },
      new AbortController().signal,
    );
    expect(okRes).toEqual({ ok: true, sessionsRevoked: 3 });
    expect(requests).toEqual([
      { kind: "reset-passphrase", passphrase: "new-correct-passphrase" },
    ]);

    replyMode = "owner_missing";
    expect(
      await transport.resetPassphrase(
        {
          accountPassword: "correct-login",
          newPassphrase: "new-correct-passphrase",
        },
        new AbortController().signal,
      ),
    ).toMatchObject({ ok: false, code: "owner_missing" });

    replyMode = "busy";
    expect(
      await transport.resetPassphrase(
        {
          accountPassword: "correct-login",
          newPassphrase: "new-correct-passphrase",
        },
        new AbortController().signal,
      ),
    ).toMatchObject({ ok: false, code: "busy" });

    replyMode = "offline";
    expect(
      await transport.resetPassphrase(
        {
          accountPassword: "correct-login",
          newPassphrase: "new-correct-passphrase",
        },
        new AbortController().signal,
      ),
    ).toMatchObject({ ok: false, code: "server_required" });

    replyMode = "drop";
    expect(
      await transport.resetPassphrase(
        {
          accountPassword: "correct-login",
          newPassphrase: "new-correct-passphrase",
        },
        new AbortController().signal,
      ),
    ).toMatchObject({ ok: false, code: "write_outcome_unknown" });
  });

  it("gates channels.resetPassphrase on trusted frame and clears credentials only on success", async () => {
    await withScratch("e43-reset-ipc", async (root) => {
      const handlers = new Map<
        string,
        (event: unknown, value: unknown) => Promise<unknown>
      >();
      const mainFrame = { url: pathToFileURL(join(root, "index.html")).href };
      const contents = Object.assign(new EventEmitter(), {
        mainFrame,
        ipc: {
          handle(
            channel: string,
            fn: (event: unknown, value: unknown) => Promise<unknown>,
          ) {
            handlers.set(channel, fn);
          },
        },
        session: {
          webRequest: { onBeforeRequest: () => {} },
          on: () => {},
          setPermissionCheckHandler: () => {},
          setPermissionRequestHandler: () => {},
        },
        setWindowOpenHandler: () => {},
      });
      const policy = assetPolicy(mainFrame.url, () => "http://127.0.0.1:49999");
      const credentials = memoryCredentials();
      let mode: "ok" | "auth_failed" | "unknown" | "throw" = "auth_failed";
      const transport = {
        http: {
          open: vi.fn(),
          read: vi.fn(),
          cancel: vi.fn(),
          close: vi.fn(),
        },
        current: () => undefined,
        discover: vi.fn(),
        initialize: vi.fn(),
        resetPassphrase: vi.fn(async () => {
          if (mode === "throw") {
            throw new RequestNotSent("secret-leak-password");
          }
          if (mode === "auth_failed") {
            return {
              ok: false as const,
              code: "auth_failed" as const,
              message: "macOS did not accept that login password.",
            };
          }
          if (mode === "unknown") {
            return {
              ok: false as const,
              code: "write_outcome_unknown" as const,
              message: "Outcome unknown.",
            };
          }
          return { ok: true as const, sessionsRevoked: 2 };
        }),
      };

      installBridge({
        contents: contents as never,
        policy,
        transport: transport as never,
        credentials,
        copyText: vi.fn(),
        setCompact: vi.fn(),
        observe: vi.fn(),
      });

      const handler = handlers.get(channels.resetPassphrase);
      expect(handler).toBeTypeOf("function");

      const trustedEvent = { sender: contents, senderFrame: mainFrame };
      await expect(
        handler?.(
          { sender: {}, senderFrame: mainFrame },
          { accountPassword: "pw", newPassphrase: "twelve-chars!" },
        ),
      ).rejects.toThrow("Todo bridge refused an untrusted frame.");

      credentials.store("saved-session-token");
      mode = "auth_failed";
      expect(
        await handler?.(trustedEvent, {
          accountPassword: "wrong",
          newPassphrase: "new-valid-passphrase",
        }),
      ).toMatchObject({ ok: false, code: "auth_failed" });
      expect(credentials.read()).toBe("saved-session-token");

      mode = "unknown";
      expect(
        await handler?.(trustedEvent, {
          accountPassword: "ok-pw",
          newPassphrase: "new-valid-passphrase",
        }),
      ).toMatchObject({ ok: false, code: "write_outcome_unknown" });
      expect(credentials.read()).toBe("saved-session-token");

      mode = "throw";
      await expect(
        handler?.(trustedEvent, {
          accountPassword: "secret-leak-password",
          newPassphrase: "new-valid-passphrase",
        }),
      ).rejects.toThrow("Todo bridge operation failed.");
      expect(credentials.read()).toBe("saved-session-token");

      mode = "ok";
      expect(
        await handler?.(trustedEvent, {
          accountPassword: "ok-pw",
          newPassphrase: "new-valid-passphrase",
        }),
      ).toEqual({ ok: true, sessionsRevoked: 2 });
      expect(credentials.read()).toBeNull();
    });
  });
});
