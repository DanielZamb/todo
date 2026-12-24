import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { chmodSync, existsSync, lstatSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "@effect/vitest";
import {
  encodeProvisioningFrame,
  type ProvisioningEndpoint,
  provisioningSocketPath,
} from "@todo/contract/provisioning";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { discoverHttp, exchange, provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const node = process.env.TODO_HTTP_TEST_NODE ?? "";
const runNode = promisify(execFile);
const discoveryClient = fileURLToPath(
  new URL("./fixtures/node-discovery.ts", import.meta.url),
);

function endpointFixture(socket: string, reply: ProvisioningEndpoint) {
  const listener = createServer({ allowHalfOpen: true }, (client) => {
    client.on("error", () => client.destroy());
    client.resume();
    client.once("end", () => client.end(encodeProvisioningFrame(reply)));
  });
  const listening = once(listener, "listening");
  listener.listen(socket);
  return {
    listening,
    async close() {
      const closed = once(listener, "close");
      listener.close();
      await closed;
    },
  };
}

describe("endpoint discovery", () => {
  it("names a differing integer major before making any HTTP call", async () => {
    const root = createScratchDirectory("m27-discover-");
    const socket = join(root.path, "fixture.sock");
    const endpoint = endpointFixture(socket, {
      kind: "endpoint",
      port: 1,
      build: "dev",
      contract_major: 2,
    });
    try {
      await endpoint.listening;
      let httpCalls = 0;
      await expect(
        discoverHttp(socket, async () => {
          httpCalls++;
          throw new Error("Unexpected request");
        }),
      ).rejects.toThrow(
        "Todo contract major mismatch: client expects 1, server reports 2",
      );
      expect(httpCalls).toBe(0);
    } finally {
      try {
        await endpoint.close();
      } finally {
        root.remove();
      }
    }
  });

  it("requires health to name the discovered build and accepts a different same-major fingerprint", async () => {
    const root = createScratchDirectory("m27-discover-");
    const socket = join(root.path, "fixture.sock");
    const endpoint = endpointFixture(socket, {
      kind: "endpoint",
      port: 1,
      build: "dev",
      contract_major: 1,
    });
    try {
      await endpoint.listening;
      const health = (build: string) => async () =>
        Response.json(
          {
            service: "todo-server",
            contract_major: 1,
            contract: "earlier-fingerprint",
            build,
          },
          { headers: { "x-todo-contract-major": "1" } },
        );
      await expect(discoverHttp(socket, health("wrong-build"))).rejects.toThrow(
        "Endpoint and /health build differ",
      );
      await expect(discoverHttp(socket, health("dev"))).resolves.toMatchObject({
        health: {
          contract: "earlier-fingerprint",
          build: "dev",
          contract_major: 1,
        },
      });
    } finally {
      try {
        await endpoint.close();
      } finally {
        root.remove();
      }
    }
  });
});

describe.skipIf(!binary || !node)(
  "packaged process and local provisioning",
  () => {
    it("publishes only after both listeners are ready and survives a restart with the same data", {
      timeout: 30000,
    }, async () => {
      const root = createScratchDirectory("m27-life-");
      const database = join(root.path, "private", "chosen.db");
      const other = join(root.path, "private", "other.db");
      const socket = provisioningSocketPath(database);
      const secret = randomBytes(24).toString("base64url");
      const server = launchServer(binary, root.path, { TODO_DB: database });
      let sibling: ReturnType<typeof launchServer> | undefined;
      let restarted: ReturnType<typeof launchServer> | undefined;
      try {
        const ready = await server.ready;
        expect(ready.build).toMatch(/^[0-9a-f]{40}$/u);
        const socketEntry = lstatSync(socket);
        expect(socketEntry.isSocket()).toBe(true);
        expect(socketEntry.mode & 0o777).toBe(0o600);
        expect(socketEntry.uid).toBe(process.getuid?.());
        const directory = join(root.path, "private");
        expect(lstatSync(directory).mode & 0o777).toBe(0o700);
        expect(lstatSync(directory).uid).toBe(process.getuid?.());

        const result = await runNode(
          node,
          [
            "--experimental-transform-types",
            "--disable-warning=ExperimentalWarning",
            discoveryClient,
            socket,
          ],
          {
            cwd: join(root.path, "elsewhere"),
            env: {
              HOME: root.path,
              USERPROFILE: root.path,
              TMPDIR: join(root.path, "tmp"),
              TODO_PORT: "0",
            },
            timeout: 7000,
          },
        );
        expect(result.stderr).toBe("");
        expect(JSON.parse(result.stdout)).toMatchObject({
          endpoint: {
            kind: "endpoint",
            build: ready.build,
            port: ready.port,
            contract_major: 1,
          },
          health: { build: ready.build, contract_major: 1 },
        });
        sibling = launchServer(binary, root.path, { TODO_DB: other });
        const siblingReady = await sibling.ready;
        expect(
          await provision(provisioningSocketPath(other), { kind: "endpoint" }),
        ).toMatchObject({ port: siblingReady.port });
        expect(siblingReady.port).not.toBe(ready.port);
        await sibling.stop();

        const reserved = exchange(socket);
        const init = encodeProvisioningFrame({
          kind: "init",
          profile: "work",
          passphrase: secret,
        });
        reserved.socket.write(init.subarray(0, 2));
        try {
          expect(await provision(socket, { kind: "endpoint" })).toMatchObject({
            port: ready.port,
          });
          expect(
            await provision(socket, { kind: "init", profile: "busy" }),
          ).toEqual({ kind: "refused", code: "busy" });
          let completedInit = false;
          const completion = reserved.response.then((value) => {
            completedInit = true;
            return value;
          });
          reserved.socket.end(init.subarray(2), () => init.fill(0));
          expect(await provision(socket, { kind: "endpoint" })).toMatchObject({
            port: ready.port,
          });
          expect(completedInit).toBe(false);
          expect(await completion).toEqual({
            kind: "initialized",
            operation_position: { generation: "initial", seq: 1 },
          });
        } finally {
          reserved.socket.destroy();
          init.fill(0);
        }

        chmodSync(directory, 0o600);
        try {
          const denied = await runNode(
            node,
            [
              "-e",
              "require('node:net').createConnection(process.argv[1]).once('connect',()=>process.exit(3)).once('error',e=>process.stdout.write(e.code))",
              socket,
            ],
            {
              env: {
                HOME: root.path,
                USERPROFILE: root.path,
                TMPDIR: join(root.path, "tmp"),
              },
              timeout: 3000,
            },
          );
          expect(denied.stdout).toBe("EACCES");
        } finally {
          chmodSync(directory, 0o700);
        }

        const http = caller(ready.port);
        await http.login(secret);
        const task = await http.write("POST", "/profiles/work/tasks", {
          title: "Keep me",
        });
        const competing = launchServer(binary, root.path, {
          TODO_DB: database,
        });
        expect(await competing.result).toMatchObject({
          code: 1,
          stdout: "",
          stderr: "todo-server: Another Todo server owns this database\n",
        });
        expect((await server.stop()).stdout.trim().split("\n")).toHaveLength(1);
        expect(existsSync(socket)).toBe(false);

        restarted = launchServer(binary, root.path, { TODO_DB: database });
        const newReady = await restarted.ready;
        expect(await provision(socket, { kind: "endpoint" })).toMatchObject({
          port: newReady.port,
        });
        const reopened = caller(newReady.port);
        await reopened.login(secret);
        expect(
          (await reopened.call("GET", `/profiles/work/tasks/${task.id}`, 200))
            .body,
        ).toMatchObject({ title: "Keep me", version: 1 });
      } finally {
        try {
          await Promise.all([
            server.stop(),
            sibling?.stop(),
            restarted?.stop(),
          ]);
        } finally {
          root.remove();
        }
      }
    });

    it("refuses an occupied owned port and a 104-byte socket, and accepts 103 bytes", {
      timeout: 26000,
    }, async () => {
      const root = createScratchDirectory("m27-port-");
      const keeper = createServer();
      const listening = once(keeper, "listening");
      keeper.listen(0, "127.0.0.1");
      try {
        await listening;
        const address = keeper.address();
        if (!address || typeof address === "string")
          throw new Error("Expected an owned loopback port");
        const conflicting = launchServer(binary, root.path, {
          TODO_PORT: String(address.port),
        });
        const refused = await conflicting.result;
        expect(refused).toMatchObject({ code: 1, stdout: "" });
        expect(refused.stderr.trimEnd().split("\n")).toHaveLength(1);
        expect(refused.stderr).toMatch(/EADDRINUSE|in use/u);
        expect(existsSync(join(root.path, ".todo", "todo.db.sock"))).toBe(
          false,
        );

        const db = (length: number) =>
          join(
            root.path,
            "a".repeat(length - Buffer.byteLength(root.path) - 8),
            "d",
          );
        const tooLong = db(104);
        const rejected = await launchServer(binary, root.path, {
          TODO_DB: tooLong,
        }).result;
        expect(rejected).toMatchObject({
          code: 1,
          stdout: "",
          stderr:
            "todo-server: Provisioning socket path uses 104 UTF-8 bytes. macOS requires fewer than 104 bytes.\n",
        });
        expect(existsSync(provisioningSocketPath(tooLong))).toBe(false);
        const good = db(103);
        const boundary = launchServer(binary, root.path, { TODO_DB: good });
        try {
          const ready = await boundary.ready;
          expect(Buffer.byteLength(provisioningSocketPath(good))).toBe(103);
          expect(
            await provision(provisioningSocketPath(good), { kind: "endpoint" }),
          ).toMatchObject({ port: ready.port, contract_major: 1 });
        } finally {
          await boundary.stop();
        }
      } finally {
        const closed = once(keeper, "close");
        keeper.close();
        try {
          await closed;
        } finally {
          root.remove();
        }
      }
    });
  },
);
