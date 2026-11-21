import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ChromiumCommands } from "../../../harness/src/electron/chromium.ts";
import {
  createContrast,
  currentProfileMetrics,
  signInMetrics,
} from "./auth-visual-metrics.ts";
import { authWindow, object } from "./auth-window.ts";

export const authVisualCaptures = [
  "m45-visual-signed-out-light",
  "m45-visual-signed-out-dark",
  "m45-visual-sidebar-profile",
] as const;

export async function probeAuthVisual({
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
  const input = object(
    JSON.parse(await readFile(join(home, "auth-input.json"), "utf8")),
  );
  if (typeof input.passphrase !== "string")
    throw new Error("Missing private scratch passphrase.");
  const passphrase = input.passphrase;
  await win.find("textbox", "Passphrase");
  await win.evaluate(`(() => {
    window.profileBootstraps = 0;
    window.addEventListener("todo:diagnostic", ({detail}) => {
      if (detail.name === "span.finished" && detail.stage === "sync_bootstrap" && detail.outcome === "completed")
        window.profileBootstraps++;
    });
  })()`);

  async function signIn() {
    await win.fill("Passphrase", passphrase);
    await win.key("Enter");
    await win.click("button", "Team 10");
    await win.find("heading", "Plan Team 10 launch");
  }

  async function appearance(mode: "Light" | "Dark") {
    await win.click("button", "Settings");
    await win.click("radio", `${mode} appearance`);
    assert.equal(
      await win.evaluate("document.documentElement.dataset.appearance"),
      mode.toLowerCase(),
    );
  }

  async function signOut(profile = "Team 10") {
    await win.click("button", `Profile: ${profile}`);
    await win.click("menuitem", "Sign out");
    await win.find("textbox", "Passphrase");
    assert.equal(
      await win.evaluate(
        "window.todo.credential.read().then(value => value === null)",
      ),
      true,
    );
  }

  const measure = async () =>
    object(
      await win.evaluate(
        `(${signInMetrics.toString()})((${createContrast.toString()})())`,
      ),
    );
  async function signedOut(
    mode: "light" | "dark",
    capture: (typeof authVisualCaptures)[number],
  ) {
    await win.waitFor(
      async () =>
        (await win.evaluate(
          'document.activeElement?.matches("input[data-agent-secret]")',
        )) === true,
      "Credential field has focus",
    );
    const idle = await measure();
    assert.equal(idle.appearance, mode);
    assert.ok(typeof idle.token === "string" && idle.token.endsWith("rem"));
    assert.equal(Number.parseFloat(idle.token), 0.45);
    const field = object(idle.field);
    const primary = object(idle.primary);
    const off = object(idle.reveal);
    const ghost = object(idle.ghost);
    assert.deepEqual(
      [field.height, primary.height, off.height, ghost.height],
      [32, 32, 32, 32],
      "32px credential controls",
    );
    assert.deepEqual(
      [field.radius, primary.radius, off.radius, ghost.radius],
      ["7.2px", "7.2px", "7.2px", "7.2px"],
      "Candidate 16 control radius",
    );
    assert.deepEqual(
      [primary.variant, ghost.variant, ghost.transparent],
      ["solid", "ghost", true],
    );
    assert.deepEqual(
      [
        off.width,
        off.track,
        off.thumbWidth,
        off.thumbHeight,
        off.thumbRadius,
        off.thumbLeft,
        off.checked,
      ],
      [36, 20, 12, 12, "50%", 4, "false"],
    );
    assert.equal(off.trackRadius, "9999px");
    for (const value of [field.edge, off.edge, off.thumb])
      assert.ok(
        typeof value === "number" && value >= 3,
        "Field, track and thumb contrast",
      );
    for (const value of [primary.text, ghost.text])
      assert.ok(
        typeof value === "number" && value >= 4.5,
        "Button text contrast",
      );

    await win.key("Tab");
    assert.equal(
      await win.evaluate('document.activeElement?.getAttribute("aria-label")'),
      "Reveal Passphrase",
    );
    await win.key("Space");
    assert.equal(
      await win.evaluate(
        'document.querySelector("input[data-agent-secret]")?.type',
      ),
      "text",
    );
    const on = object((await measure()).reveal);
    assert.deepEqual([on.checked, on.thumbLeft], ["true", 20]);
    for (const value of [on.edge, on.thumb])
      assert.ok(
        typeof value === "number" && value >= 3,
        "Checked switch contrast",
      );
    await win.key("Space");
    assert.equal(
      await win.evaluate(
        'document.querySelector("input[data-agent-secret]")?.type',
      ),
      "password",
    );

    await win.key("Tab");
    await win.key("Tab");
    const focused = object((await measure()).ghost);
    assert.deepEqual(
      [focused.focused, focused.underline, focused.outline, focused.offset],
      [true, "underline", "2px", "2px"],
      "Ghost button focus",
    );
    assert.ok(
      typeof focused.focusContrast === "number" && focused.focusContrast >= 3,
    );
    assert.ok(
      typeof focused.text === "number" && focused.text >= 4.5,
      "Ghost text on the focus fill",
    );
    await win.capture(home, capture);
    await win.hover("button", "Use an Access Token");
    const hovered = object((await measure()).ghost);
    assert.deepEqual(
      [hovered.hovered, hovered.transparent, hovered.underline],
      [true, false, "underline"],
      "Ghost button hover",
    );
    assert.ok(typeof hovered.text === "number" && hovered.text >= 4.5);
    await win.key("Enter");
    await win.find("textbox", "Access Token");
    await win.click("button", "Use a passphrase");
    await win.find("textbox", "Passphrase");
    report({ kind: "sign-in-appearance", idle, on, focused, hovered, capture });
  }

  await signIn();
  await appearance("Light");
  await signOut();
  await signedOut("light", authVisualCaptures[0]);

  await signIn();
  await appearance("Dark");
  await win.click("button", "All tasks");
  await win.find("heading", "Plan Team 10 launch");
  assert.equal(
    await win.evaluate(
      `Boolean(window.profileTask = Array.from(document.querySelectorAll("article h2")).find(node => node.textContent === "Plan Team 10 launch"))`,
    ),
    true,
    "Remember the live Task node for comparison",
  );
  const before = await win.evaluate("window.profileBootstraps");
  assert.equal(
    before,
    2,
    "Both real sign-ins opened one authorized Bootstrap each",
  );
  await win.click("button", "Profile: Team 10");
  await win.find("menuitemradio", "Team 2");
  await win.find("menuitemradio", "Team 10");
  const profile = object(
    await win.evaluate(
      `(${currentProfileMetrics.toString()})((${createContrast.toString()})())`,
    ),
  );
  assert.deepEqual(
    [
      profile.name,
      profile.declaredChecked,
      profile.enabled,
      profile.equallyOpaque,
      profile.sameForeground,
    ],
    ["Team 10", "true", true, true, true],
  );
  const indicator = object(profile.indicator);
  assert.ok(
    typeof profile.textContrast === "number" && profile.textContrast >= 4.5,
    "Current Profile text contrast",
  );
  for (const property of ["width", "height", "gap", "rightPadding"])
    assert.ok(
      typeof indicator[property] === "number" && indicator[property] > 0,
      `Separate Profile check ${property}`,
    );
  await win.capture(home, authVisualCaptures[2]);
  await win.click("menuitemradio", "Team 10");
  await win.waitFor(
    async () =>
      (await win.evaluate(
        'document.querySelector("[aria-label=\\"Profile: Team 10\\"]")?.getAttribute("aria-expanded") === "false"',
      )) === true,
    "Selecting the current Profile closes the menu",
  );
  await win.evaluate(
    "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 150))))",
  );
  const after = await win.evaluate("window.profileBootstraps");
  assert.equal(after, before, "Choosing current Profile opens zero Bootstraps");
  assert.equal(
    await win.evaluate("window.profileTask?.isConnected"),
    true,
    "The live Task node stayed mounted",
  );
  report({
    kind: "reselect-current-profile",
    bootstrapBefore: before,
    bootstrapAfter: after,
    taskUnchanged: true,
    profile,
  });

  await win.click("button", "Profile: Team 10");
  await win.click("menuitemradio", "Team 2");
  await win.find("heading", "Review Team 2 release");
  assert.equal(
    await win.evaluate("window.profileBootstraps"),
    3,
    "The alternate Profile opens one authorized Bootstrap",
  );
  report({
    kind: "select-alternate-profile",
    profile: "Team 2",
    bootstrapCount: 3,
  });
  await signOut("Team 2");
  await signedOut("dark", authVisualCaptures[1]);
}
