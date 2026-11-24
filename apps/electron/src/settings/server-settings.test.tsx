import { expect, it } from "@effect/vitest";
import type { ManagedServerReport } from "@todo/client-core";
import { renderToStaticMarkup } from "react-dom/server";
import { ServerSettings } from "./server-settings.tsx";
import {
  type ServerSettingsState,
  serverSettingsView,
} from "./server-settings-state.ts";

// The section's markup (P2 36eba94c), drawn from literal reports.
const running: ManagedServerReport = {
  label: "com.todo.server",
  path: "/scratch/user-home/Library/LaunchAgents/com.todo.server.plist",
  installed: true,
  loaded: true,
  configuration: {
    executable: "/scratch/user-home/.todo/server/todo-server",
    database: "/scratch/data/todo.db",
    port: 4311,
  },
  installedBuild: { build: "b1", contract: "c1" },
  bundledBuild: { build: "b1", contract: "c1" },
  needsUpdate: false,
  endpoint: "http://127.0.0.1:4311",
};
const nothing: ManagedServerReport = {
  ...running,
  installed: false,
  loaded: false,
  configuration: null,
  installedBuild: null,
  endpoint: null,
};
const state = (
  value: ManagedServerReport,
  extra: Partial<Extract<ServerSettingsState, { kind: "report" }>> = {},
): ServerSettingsState => ({
  kind: "report",
  report: value,
  busy: null,
  error: null,
  confirmUninstall: false,
  ...extra,
});

function draw(value: ServerSettingsState, database = "", port = "4311") {
  return renderToStaticMarkup(
    <ServerSettings
      view={serverSettingsView(value, { database })}
      database={database}
      port={port}
      onDatabase={() => undefined}
      onPort={() => undefined}
      onAction={() => undefined}
      onConfirm={() => undefined}
      onCancel={() => undefined}
    />,
  );
}
const button = (html: string, id: string) =>
  html.match(
    new RegExp(
      `<button[^>]*data-testid="server-${id}"[^>]*>[\\s\\S]*?</button>`,
    ),
  )?.[0] ?? "";

it("draws the heading, the rows as a list of terms and values, and the footnote", () => {
  const html = draw(state(running));
  expect(html).toContain('<h2 id="server-title">Managed local server</h2>');
  expect(html).toContain("<dt>Status</dt><dd>Running</dd>");
  expect(html).toContain(
    "<dt>Managed address</dt><dd>http://127.0.0.1:4311</dd>",
  );
  expect(html).toContain("The database and server logs remain.");
});

it("draws the two fields and their note only while nothing is installed", () => {
  const empty = draw(state(nothing), "/scratch/d.db", "4311");
  expect(empty).toContain('aria-label="Absolute database path"');
  expect(empty).toContain('aria-label="Loopback port"');
  expect(empty).toContain('value="/scratch/d.db"');
  expect(empty).toContain("Choose the database explicitly.");
  const installed = draw(state(running));
  expect(installed).not.toContain("Absolute database path");
  expect(installed).not.toContain("Loopback port");
});

it("draws Install off without a database and on with one", () => {
  expect(button(draw(state(nothing), ""), "install")).toContain("disabled");
  expect(
    button(draw(state(nothing), "/scratch/d.db"), "install"),
  ).not.toContain("disabled");
});

it("draws a running server's controls: Repair and Restart server with their help, no Install, no Update", () => {
  const html = draw(state(running));
  expect(button(html, "repair")).toContain(">Repair<");
  expect(button(html, "repair")).toContain(
    'title="Repair the LaunchAgent using its saved configuration and restart the server."',
  );
  expect(button(html, "restart")).toContain(">Restart server<");
  expect(button(html, "restart")).toContain(
    'title="Restart the installed managed server using its saved configuration."',
  );
  expect(button(html, "install")).toBe("");
  expect(button(html, "update")).toBe("");
  expect(button(html, "refresh")).not.toContain("disabled");
});

it("draws Update server when the installed build differs", () => {
  const html = draw(state({ ...running, needsUpdate: true }));
  expect(button(html, "update")).toContain(">Update server<");
});

it("draws the real home folder as one sentence and three controls that say 'Not available yet'", () => {
  const html = draw({ kind: "real_home" });
  expect(html).toContain(
    "The managed server isn&#x27;t installed into your own home folder yet. That comes with the switch to this app, and only you can decide when that happens.",
  );
  expect(html).not.toContain("<dl");
  for (const id of ["refresh", "install", "uninstall"]) {
    expect(button(html, id)).toContain('aria-disabled="true"');
    expect(button(html, id)).toContain('title="Not available yet"');
    expect(button(html, id)).not.toMatch(/\sdisabled(=|\s|>)/);
  }
});

it("draws the failure as an alert and the wait as a status, with every control off while it waits", () => {
  const failed = draw(
    state(running, { error: "Server repair failed (1): no" }),
  );
  expect(failed).toContain(
    '<p class="server-error" role="alert">Server repair failed (1): no</p>',
  );
  const busy = draw(state(running, { busy: "repair" }));
  expect(busy).toContain(
    '<p class="server-progress" role="status">Reading server lifecycle…</p>',
  );
  for (const id of ["refresh", "repair", "uninstall"])
    expect(button(busy, id)).toContain("disabled");
});

it("draws the uninstall question with its two buttons, only when asked", () => {
  const asked = draw(state(running, { confirmUninstall: true }));
  expect(asked).toContain("Stop and uninstall the managed server?");
  expect(button(asked, "confirm")).toContain(">Uninstall server<");
  expect(button(asked, "cancel")).toContain(">Cancel<");
  const plain = draw(state(running));
  expect(plain).not.toContain("Stop and uninstall");
  expect(button(plain, "confirm")).toBe("");
});

it("names no unit, round or id in what it draws", () => {
  for (const value of [
    { kind: "real_home" },
    { kind: "reading" },
    state(running),
    state(nothing),
  ] as ServerSettingsState[])
    expect(draw(value).replace(/<[^>]+>/g, " ")).not.toMatch(
      /M\d-\d|milestone|round|P[123] [0-9a-f]{8}/i,
    );
});
