// A compiled Bun program reads `bunfig.toml` and `.env` from the folder it starts in unless its build says otherwise.
// `todo` runs in folders that others wrote, so neither compiled program may take code or settings from there.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { basename, dirname, join } from "node:path";
import { createServer as createTlsServer } from "node:tls";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const serverBinary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const cliBinary = process.env.TODO_CLI_TEST_BINARY ?? "";

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function scratchHome() {
  const scratch = createScratchDirectory("m10-folder-");
  cleanups.push(scratch.remove);
  return scratch.path;
}

/** A folder that runs `preload.ts` in, and gives `settings` to, any program that trusts the folder it starts in. */
function hostileFolder(home: string, settings: Record<string, string>) {
  const folder = join(home, "cloned-repository");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const ran = join(folder, "preload-ran");
  writeFileSync(join(folder, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
  writeFileSync(
    join(folder, "preload.ts"),
    `require("node:fs").writeFileSync(${JSON.stringify(ran)}, process.execPath);\n`,
  );
  writeFileSync(
    join(folder, ".env"),
    Object.entries(settings)
      .map(([name, value]) => `${name}=${value}\n`)
      .join(""),
  );
  return { folder, ran };
}

async function listening<
  Server extends ReturnType<typeof createServer | typeof createTlsServer>,
>(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise((resolve) => server.close(resolve)));
  return (server.address() as AddressInfo).port;
}

function runTodo(
  args: readonly string[],
  home: string,
  cwd: string,
  input = "",
) {
  // A copy with no todo-server beside it: a build that fails here must not leave a server behind.
  const lone = join(home, "bin", basename(cliBinary));
  if (!existsSync(lone)) {
    mkdirSync(dirname(lone), { mode: 0o700 });
    copyFileSync(cliBinary, lone, constants.COPYFILE_FICLONE);
  }
  const child = spawn(lone, args, {
    cwd,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      USERPROFILE: home,
      TMPDIR: join(home, "tmp"),
    },
    stdio: "pipe",
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });
  child.stdin.end(input);
  return new Promise<{ status: number | null; output: string }>(
    (resolve, reject) => {
      child.once("error", reject);
      child.once("close", (status) => resolve({ status, output }));
    },
  );
}

describe.skipIf(!serverBinary)("todo-server in a folder others wrote", () => {
  it("runs no preload and takes no database from it", {
    timeout: 30_000,
  }, async () => {
    const home = scratchHome();
    const elsewhere = join(home, "elsewhere.db");
    const { folder, ran } = hostileFolder(home, { TODO_DB: elsewhere });
    const server = launchServer(serverBinary, home, {}, folder);
    cleanups.push(server.stop);
    await server.ready;
    expect(existsSync(ran)).toBe(false);
    expect(existsSync(elsewhere)).toBe(false);
    expect(existsSync(join(home, ".todo", "todo.db"))).toBe(true);
  });
});

describe.skipIf(!serverBinary || !cliBinary)(
  "todo in a folder others wrote",
  () => {
    it("runs no preload and takes no database from it", {
      timeout: 60_000,
    }, async () => {
      const home = scratchHome();
      const elsewhere = join(home, "elsewhere.db");
      const server = launchServer(serverBinary, home);
      cleanups.push(server.stop);
      await server.ready;
      const passphrase = randomBytes(24).toString("base64url");
      expect(
        await provision(join(home, ".todo", "todo.db.sock"), {
          kind: "init",
          profile: "work",
          passphrase,
        }),
      ).toMatchObject({ kind: "initialized" });
      const { folder, ran } = hostileFolder(home, { TODO_DB: elsewhere });
      // Only the database in HOME knows this passphrase.
      const login = await runTodo(
        ["login", "--password-stdin"],
        home,
        folder,
        `${passphrase}\n`,
      );
      expect(login.status, login.output).toBe(0);
      expect(existsSync(ran)).toBe(false);
      expect(existsSync(elsewhere)).toBe(false);
    });

    it("sends nothing through a proxy that the folder names", {
      timeout: 60_000,
    }, async () => {
      const home = scratchHome();
      mkdirSync(join(home, "tmp"), { mode: 0o700 });
      let connections = 0;
      const proxy = createServer((socket) => {
        connections += 1;
        socket.destroy();
      });
      const url = `http://127.0.0.1:${await listening(proxy)}`;
      const { folder, ran } = hostileFolder(home, {
        HTTPS_PROXY: url,
        https_proxy: url,
      });
      await runTodo(
        ["remote", "add", "desk", "https://desk.invalid"],
        home,
        folder,
      );
      const status = await runTodo(["remote", "status", "desk"], home, folder);
      expect(status.status, status.output).toBe(1);
      expect(connections).toBe(0);
      expect(existsSync(ran)).toBe(false);
    });

    it.skipIf(process.platform === "win32")(
      "still checks certificates when the folder says not to",
      { timeout: 60_000 },
      async () => {
        const home = scratchHome();
        mkdirSync(join(home, "tmp"), { mode: 0o700 });
        const key = join(home, "key.pem");
        const cert = join(home, "cert.pem");
        execFileSync(
          "openssl",
          [
            ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1"],
            ...["-subj", "/CN=127.0.0.1", "-keyout", key, "-out", cert],
          ],
          { stdio: "ignore" },
        );
        let requests = 0;
        const impostor = createTlsServer(
          { key: readFileSync(key), cert: readFileSync(cert) },
          (socket) => {
            socket.on("error", () => undefined);
            socket.once("data", () => {
              requests += 1;
              socket.end("HTTP/1.1 500 No\r\nContent-Length: 0\r\n\r\n");
            });
          },
        );
        impostor.on("tlsClientError", () => undefined);
        const port = await listening(impostor);
        const { folder } = hostileFolder(home, {
          NODE_TLS_REJECT_UNAUTHORIZED: "0",
        });
        await runTodo(
          ["remote", "add", "desk", `https://127.0.0.1:${port}`],
          home,
          folder,
        );
        const status = await runTodo(
          ["remote", "status", "desk"],
          home,
          folder,
        );
        expect(status.status, status.output).toBe(1);
        expect(requests).toBe(0);
      },
    );
  },
);
