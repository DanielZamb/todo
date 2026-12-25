// What a command for a remote host says and does when something went wrong there, and where it says a change went.
import { describe, expect, it } from "@effect/vitest";
import { exitStatus } from "@todo/contract";
import { event } from "../../../packages/client-core/test/patch-wires.ts";
import {
  full,
  task as syncTask,
  work,
} from "../../../packages/client-core/test/sync-fixture.ts";
import { attachmentLocation } from "../src/attachment-shape.ts";
import { remoteDatabase } from "../src/remote-store.ts";
import { remoteToken, sessionFile } from "../src/session-files.ts";
import {
  type Home,
  host,
  scratchHome,
  session,
  todo,
  todoJson,
  todoWithInput,
  token,
} from "./remote-home.ts";
import { PeerRefusal, PeerStream, type WireRequest } from "./transport-peer.ts";

const one = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111";
const two = "5c1f3a7e-0b1c-4d2e-9a3b-222222222222";
const three = "5c1f3a7e-0b1c-4d2e-9a3b-333333333333";
const bootstrap = full({
  tasks: [one, two, three].map((id) => syncTask(id)),
});
const listed = (id: string) => ({
  ...work,
  id,
  name: id,
  open_task_count: 0,
  inbox_task_count: 0,
});
const written = {
  ...syncTask(one),
  operation_position: { generation: "initial", seq: 8 },
};
const unauthorized = new PeerRefusal(401, {
  _tag: "Unauthorized",
  message: "invalid or expired session",
  ...exitStatus(3),
});
const forbidden = (message: string) =>
  new PeerRefusal(403, { _tag: "Forbidden", message, ...exitStatus(3) });

/** A host that stores every change, as far as these commands look, unless `answer` says otherwise. */
const deskHost = (
  answer: (request: WireRequest) => object | "close" | undefined = () =>
    undefined,
) =>
  host((request) => {
    const other = answer(request);
    if (other !== undefined) return other as object;
    if (request.path === "/profiles") return ["work", "home"].map(listed);
    if (request.method === "POST") return written;
    // Facts that a report adds from a second read: this host does not have them, and the command says so.
    if (request.path?.endsWith("/patches"))
      return new PeerStream(event("bootstrap", bootstrap, bootstrap.cursor));
    return undefined;
  });

async function withDesk(
  answer?: Parameters<typeof deskHost>[0],
  { asDefault = false }: { readonly asDefault?: boolean } = {},
) {
  const home = scratchHome();
  const server = await deskHost(answer);
  await todo(
    home,
    ...["remote", "add", "desk", server.origin],
    ...(asDefault ? ["--use"] : []),
  );
  const database = remoteDatabase(home.directory, "desk");
  return {
    home,
    server,
    token: remoteToken(database),
    signIn: sessionFile(database, { profile: "work" }),
  };
}
const desk = ["--profile", "work", "--remote", "desk"];
const add = (home: Home) => todo(home, "add", "Buy milk", ...desk);

/** The host ended the sign-in and still knows the token. */
const endedSignIn = ({ authorization }: WireRequest) =>
  authorization === `Bearer ${session}` ? unauthorized : undefined;

describe("an ended sign-in beside an Access Token", () => {
  it("lets the token run every command that a token may run", async () => {
    const it = await withDesk(endedSignIn);
    it.signIn.save(session);
    it.token.save(token);
    for (const argv of [["add", "Buy milk"], ["profile", "list"], ["whoami"]]) {
      const done = await todo(it.home, ...argv, ...desk);
      expect(done.exitCode, argv.join(" ")).toBe(0);
      expect(done.stderr).toContain(
        "The sign-in on desk has ended, so this command uses the stored Access Token. todo logout --profile work --remote desk forgets the old sign-in.",
      );
    }
    const writes = it.server.requests.filter(({ method }) => method === "POST");
    expect(writes).toMatchObject([{ authorization: `Bearer ${token}` }]);
    expect((await todoJson(it.home, "remote", "status", "desk")).json).toEqual(
      expect.objectContaining({ auth: "accepted" }),
    );
    // The host decides whether a sign-in has ended, so nothing here is deleted for it.
    expect(it.signIn.read()).toBe(session);
  });

  it("still asks the Owner to sign in for a command of the Owner", async () => {
    const it = await withDesk(endedSignIn);
    it.signIn.save(session);
    it.token.save(token);
    const refused = await todoJson(it.home, "token", "list", ...desk);
    expect(refused).toMatchObject({
      exitCode: 3,
      json: {
        code: "auth_required",
        message:
          "invalid or expired session; run todo login --profile work --remote desk",
      },
    });
    expect(it.server.calls().join()).not.toContain(token);
  });

  it("changes nothing when no token is stored, or when the token was refused itself", async () => {
    const it = await withDesk(({ path }) =>
      path === "/health" ? undefined : unauthorized,
    );
    it.signIn.save(session);
    const alone = await todoJson(it.home, "list", ...desk);
    expect(alone.json.message).toBe(
      "invalid or expired session; run todo login --profile work --remote desk, or store a new Access Token of the host with todo remote token desk",
    );
    it.signIn.remove(session);
    it.token.save(token);
    const refused = await todo(it.home, "list", ...desk);
    expect(refused.exitCode).toBe(3);
    expect(refused.stderr).not.toContain("uses the stored Access Token");
  });

  it("is forgotten by logout although the host refuses it", async () => {
    const it = await withDesk(endedSignIn);
    it.signIn.save(session);
    it.token.save(token);
    const out = await todo(it.home, "logout", ...desk);
    expect(out.exitCode).toBe(0);
    expect(it.signIn.exists()).toBe(false);
    expect(it.token.read()).toBe(token);
    expect(it.server.calls()).toEqual([
      `DELETE /auth/session Bearer ${session}`,
    ]);
  });

  it("stays when the host could not be asked", async () => {
    const it = await withDesk(({ method }) =>
      method === "DELETE" ? "close" : undefined,
    );
    it.signIn.save(session);
    expect((await todo(it.home, "logout", ...desk)).exitCode).toBe(1);
    expect(it.signIn.read()).toBe(session);
  });
});

describe("a credential that may not do this", () => {
  it.each([
    [
      "write_scope",
      "The Access Token stored for desk only reads. Issue one on the host with todo token issue <name> --scope read-write and store it with todo remote token desk, or run todo login --profile work --remote desk.",
    ],
    [
      "owner_required",
      "Only the Owner of desk may do this, and an Access Token is stored for it. Run todo login --profile work --remote desk.",
    ],
  ])("is told apart from one that has ended: %s", async (reason, message) => {
    const it = await withDesk(({ method }) =>
      method === "POST" ? forbidden(reason) : undefined,
    );
    it.token.save(token);
    const refused = await todoJson(it.home, "add", "Buy milk", ...desk);
    expect(refused).toMatchObject({
      exitCode: 3,
      json: { code: "auth_required", message },
    });
  });
});

describe("a change on a remote host", () => {
  it("says where it was saved, in text on stderr and in JSON as the last field", async () => {
    const it = await withDesk();
    it.token.save(token);
    const text = await add(it.home);
    expect(text).toMatchObject({ exitCode: 0 });
    expect(text.stderr).toContain("Saved on desk\n");
    expect(text.stdout).not.toContain("Saved on");
    const json = await todoJson(it.home, "add", "Buy milk", ...desk);
    expect(json).toMatchObject({ exitCode: 0, json: { host: "desk" } });
    expect(Object.keys(json.json).at(-1)).toBe("host");
    expect(json.stderr).not.toContain("Saved on");
  });

  it("is not claimed by a command that only read, or whose change was refused", async () => {
    const it = await withDesk(({ method }) =>
      method === "POST" ? unauthorized : undefined,
    );
    it.token.save(token);
    for (const argv of [
      ["profile", "list"],
      ["add", "Buy milk"],
    ]) {
      const text = await todo(it.home, ...argv, ...desk);
      expect(text.stderr).not.toContain("Saved on");
      const { json } = await todoJson(it.home, ...argv, ...desk);
      expect(json).not.toHaveProperty("host");
    }
  });
});

describe("a change whose answer got lost", () => {
  it("is not sent again, and says for that command how to find out", async () => {
    const it = await withDesk(({ method }) =>
      method === "POST" ? "close" : undefined,
    );
    it.token.save(token);
    for (const [hint, ...argv] of [
      [
        "look for its title with todo list --profile work --remote desk before you add the Task again",
        ...["add", "Buy milk"],
      ],
      [
        `read the Task with todo show <task-id> --profile work --remote desk. If its Version went up`,
        ...["done", one, "--expected-version", "1"],
      ],
    ] as const) {
      const before = it.server.requests.length;
      const lost = await todoJson(it.home, ...argv, ...desk);
      expect(lost).toMatchObject({
        exitCode: 1,
        json: { code: "write_outcome_unknown" },
      });
      expect(lost.stderr).toContain(`hint: ${hint}`);
      const sent = it.server.requests
        .slice(before)
        .filter(({ method }) => method === "POST");
      expect(sent).toHaveLength(1);
    }
  });

  it("ends a batch of copies with a report of every Task", async () => {
    let copies = 0;
    const it = await withDesk(({ method, path }) => {
      if (method !== "POST" || !path?.endsWith("/copy")) return undefined;
      copies += 1;
      return copies === 1 ? undefined : "close";
    });
    it.token.save(token);
    const copy = (...ids: readonly string[]) =>
      todoJson(it.home, "copy", ...ids, "--to", "home", ...desk);
    const stopped = await copy(one, two, three);
    expect(stopped.exitCode).toBe(1);
    expect(stopped.json).toMatchObject({
      code: "write_outcome_unknown",
      results: [
        { source_id: one, outcome: "copied" },
        {
          source_id: two,
          outcome: "unknown",
          message: expect.stringContaining("may have applied"),
        },
        { source_id: three, outcome: "not-sent" },
      ],
      host: "desk",
    });
    expect(copies).toBe(2);
    expect(stopped.stderr).toContain("hint: look for the copies");
    // One Task has no row to tell apart, so its failure is the whole report as before.
    const single = await copy(two);
    expect(single.json.code).toBe("write_outcome_unknown");
    expect(single.json).not.toHaveProperty("results");
  });
});

describe("the files of another computer", () => {
  it("are never looked for on this one", async () => {
    const path = String.raw`C:\notes\plan.txt`;
    const it = await withDesk(({ method }) =>
      method === "POST"
        ? {
            ...written,
            attachments: [
              {
                id: "attachment-1",
                name: "plan.txt",
                added_at: "2030-01-01T00:00:00Z",
                kind: "file",
                // A file that this computer has, so that looking for it would say `true`.
                path: import.meta.filename,
              },
            ],
          }
        : undefined,
    );
    it.token.save(token);
    const attached = await todoJson(
      it.home,
      ...["attach", one, path, "--expected-version", "1"],
      ...desk,
    );
    expect(attached.exitCode).toBe(0);
    expect(attached.json.task.attachments).toMatchObject([{ exists: null }]);
    const sent = it.server.requests.find(({ method }) => method === "POST");
    expect(JSON.parse(sent?.body ?? "{}").location).toEqual({
      kind: "file",
      path,
    });
  });

  it("tell a Windows path from a link", () => {
    for (const path of [String.raw`C:\a b.txt`, "d:/notes/a.txt"])
      expect(attachmentLocation(path, "desk")).toMatchObject({
        kind: "file",
        path,
      });
    expect(attachmentLocation("/srv/a.txt", "desk")).toMatchObject({
      kind: "file",
      path: "/srv/a.txt",
    });
    expect(attachmentLocation("https://example.com/a", "desk")).toMatchObject({
      kind: "link",
    });
  });
});

describe("the default host", () => {
  it("is said to be gone when it is removed", async () => {
    for (const json of [false, true]) {
      const { home } = await withDesk(undefined, { asDefault: true });
      const removed = await todo(
        home,
        ...["remote", "remove", "desk"],
        ...(json ? ["--format", "json"] : []),
      );
      expect(removed.exitCode).toBe(0);
      expect(json ? removed.stderr : removed.stdout).toContain(
        "Commands that name no host use this computer now",
      );
      if (json) expect(() => JSON.parse(removed.stdout)).not.toThrow();
    }
    const { home } = await withDesk();
    const other = await todo(home, "remote", "remove", "desk");
    expect(other.stdout + other.stderr).not.toContain("use this computer now");
  });

  it("does not let the bare wizard fall back to this computer", async () => {
    const { home, server } = await withDesk(undefined, { asDefault: true });
    for (const argv of [["--wizard"], ["profile", "--wizard"]]) {
      const refused = await todoWithInput(home, "", ...argv);
      expect(refused.exitCode, argv.join(" ")).toBe(2);
      expect(refused.stderr).toContain("your commands use desk");
      expect(refused.stderr).toContain("todo add --wizard");
    }
    expect(server.calls()).toEqual([]);
  }, 30_000);
});
