import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ChromiumCommands } from "../../../harness/src/electron/chromium.ts";
import { authWindow, object } from "./auth-window.ts";
import { probeControlledHistory } from "./history-controlled-probe.ts";

export async function probeControlledAuth({
  send,
  entry,
  signal,
  home,
  report,
}: {
  send: ChromiumCommands;
  entry: URL;
  signal: AbortSignal;
  home: string;
  report: (fields: object) => void;
}) {
  const win = await authWindow(send, entry, signal);
  const port = Number(process.env.TODO_ELECTRON_SCRATCH_PORT);
  const replacement = Number(
    process.env.TODO_ELECTRON_SCRATCH_REPLACEMENT_PORT,
  );
  assert.ok(
    port > 0 &&
      replacement > 0 &&
      port !== replacement &&
      ![port, replacement].some((p) => p === 4310 || p === 14310),
  );
  async function peer(
    path: string,
    target = port,
    method = path === "census" ? "GET" : "POST",
  ) {
    const response = await fetch(`http://127.0.0.1:${target}/fixture/${path}`, {
      method,
      signal,
      redirect: "error",
    });
    return object(await response.json());
  }
  async function census(field: string, count: number) {
    await win.waitFor(
      async () => (await peer("census"))[field] === count,
      `Census ${field} expected ${count}`,
    );
  }
  const input = object(
    JSON.parse(await readFile(join(home, "auth-input.json"), "utf8")),
  );
  if (typeof input.token !== "string")
    throw new Error("Missing controlled private Token.");
  const token = input.token;
  await win.find("textbox", "Passphrase");
  const labels = await win.evaluate(
    "window.authFixtureAgent.snapshot().map(entry => entry.label)",
  );
  assert.ok(
    Array.isArray(labels) &&
      labels.includes("Passphrase") &&
      labels.includes("Reveal Passphrase") &&
      labels.includes("Sign in"),
  );
  const agentResult = await win.evaluate(
    'window.authFixtureAgent.act({steps: [{ref: "Use an Access Token", action: "press"}]}).then(result => result.ok)',
  );
  assert.equal(agentResult, true);
  await win.fill("Access Token", token);
  await win.key("Enter");
  await win.find("button", "Shared (work)");
  await win.find("button", "Shared (home)");
  await win.click("button", "Shared (work)");
  await win.find("heading", "Authorized Work before switch");
  await win.click("button", "Profile: Shared");
  await win.click("menuitemradio", "Shared (home)");
  await census("heldHome", 1);
  await win.find("StaticText", "Loading Profile…");
  assert.ok(
    !(await win.elements()).some(
      ({ name }) =>
        name === "Authorized Work before switch" || name === "Profile: Shared",
    ),
  );
  await win.click("button", "Shared (work)");
  await win.find("heading", "Authorized Work before switch");
  await census("heldHomeClosed", 1);
  await peer("bootstrap-release");
  assert.ok(
    !(await win.elements()).some(
      ({ name }) => name === "Late old Bootstrap Task",
    ),
  );
  report({
    kind: "racing-bootstrap",
    oldStreamCancelled: true,
    obsoleteTitleVisible: false,
    survivingProfile: "work",
  });

  await peer("delete-work");
  await win.find("heading", "Same name, replacement Profile");
  const recovered = await peer("census");
  assert.equal(recovered.profileProbeNotFound, 1);
  assert.equal(recovered.directoriesA, 2);
  report({
    kind: "controlled-profile-deletion",
    probe404: 1,
    directoryRefreshes: 1,
    selectedProfile: "home",
  });

  await win.click("button", "Dispatch fixture write");
  await census("uploads", 1);
  await peer("select-b");
  await win.click("button", "More actions");
  await win.click("menuitem", "Reconnect");
  await win.find("heading", "Authorized Home on new port");
  await win.find(
    "StaticText",
    "The server may have applied this command. Inspect History before retrying.",
  );
  await census("oldFeedsClosed", 1);
  await census("writeClosed", 1);
  assert.deepEqual(await win.evaluate("window.controlledIntent"), {
    kind: "unknown",
    code: "write_outcome_unknown",
    recovery: { kind: "history", task: "draft" },
  });
  const connected = await peer("census");
  assert.equal(connected.socketReads, 2);
  assert.equal(connected.directoriesB, 1);
  assert.equal(connected.writeDispatchesA, 1);
  assert.equal(connected.writeDispatchesB, 0);
  await win.click("button", "Open History");
  await win.find("StaticText", "No History entries.");
  await win.capture(home, "m45-reconnect");
  report({
    kind: "rendered-reconnect",
    oldPort: port,
    port: replacement,
    oldFeedCancelled: true,
    outcome: "write_outcome_unknown",
    dispatches: [1, 0],
    recovery: "No History entries.",
  });

  await win.click("button", "Back to Tasks");
  await probeControlledHistory({
    win,
    peer: (path) => peer(path, replacement),
    census,
    report,
  });

  await peer("hold-history", replacement);
  await win.click("button", "Open History");
  await census("heldHistory", 2);
  await win.find("StaticText", "Loading History…");
  await win.click("button", "Sign out from fixture");
  await win.find("textbox", "Passphrase");
  await census("heldHistoryClosed", 2);
  await peer("history-release", replacement);
  assert.ok(
    !(await win.elements()).some(
      ({ name }) =>
        name === "Authorized Home on new port" ||
        name === "No History entries." ||
        name === "Profile: Shared",
    ),
  );
  assert.equal(
    await win.evaluate(
      "window.todo.credential.read().then(value => value === null)",
    ),
    true,
  );
  report({
    kind: "late-history",
    requestCancelled: true,
    obsoleteHistoryVisible: false,
    credentialCleared: true,
  });

  await win.click("button", "Use an Access Token");
  await win.fill("Access Token", token);
  await win.key("Enter");
  await win.find("heading", "Authorized Home on new port");
  await peer("drop-directory", replacement);
  await win.click("button", "More actions");
  await win.click("menuitem", "Reconnect");
  await win.find(
    "StaticText",
    "Could not complete the request. Check the Todo server and try again.",
  );
  assert.equal(
    await win.evaluate(
      "window.todo.credential.read().then(value => value !== null)",
    ),
    true,
  );
  await win.click("button", "Retry connection");
  await win.find("heading", "Authorized Home on new port");
  report({
    kind: "directory-interruption",
    rendered:
      "Could not complete the request. Check the Todo server and try again.",
    savedCredentialPreserved: true,
    retryRestored: true,
  });
  await win.click("button", "Profile: Shared");
  await win.click("menuitem", "Sign out");
  await win.find("textbox", "Passphrase");
  report({ kind: "controlled-final-census", ...(await peer("census")) });
}
