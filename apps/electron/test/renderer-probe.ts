import assert from "node:assert/strict";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  type ChromiumCommands,
  chromiumWindow,
} from "../../../harness/src/electron/chromium.ts";

type Native = {
  write: (line: string) => void;
  lines: readonly string[];
  home: string;
};

function fields(value: unknown): Record<string, unknown> {
  assert.ok(value && typeof value === "object" && !Array.isArray(value));
  return Object.fromEntries(Object.entries(value));
}

function items(value: unknown): unknown[] {
  assert.ok(Array.isArray(value));
  return value;
}

function named(value: unknown) {
  return value === undefined ? undefined : fields(value).value;
}

const keys = {
  Tab: 9,
  Enter: 13,
  Escape: 27,
  ArrowDown: 40,
  ArrowRight: 39,
  Home: 36,
  End: 35,
  Space: 32,
} as const;

type Locator = readonly [role: string, name: string];
const heading = (name: string): Locator => ["heading", name];
const button = (name: string): Locator => ["button", name];
const radio = (name: string): Locator => ["radio", name];

export async function probeRenderer({
  send,
  entry,
  signal,
  native,
  fixture,
  report,
}: {
  send: ChromiumCommands;
  entry: URL;
  signal: AbortSignal;
  native: Native;
  fixture: boolean;
  report: (fields: object) => void;
}) {
  let serial = 0;
  const browser = await chromiumWindow(send, entry, signal);
  const targets = fields(await send("Target.getTargets", {}, signal));
  const target = items(targets.targetInfos)
    .map(fields)
    .find((item) => item.url === entry.href);
  assert.ok(target && typeof target.targetId === "string");
  const { sessionId } = fields(
    await send(
      "Target.attachToTarget",
      { targetId: target.targetId, flatten: true },
      signal,
    ),
  );
  assert.ok(typeof sessionId === "string");
  const command = (
    method: string,
    params: Parameters<ChromiumCommands>[1] = {},
  ) => send(method, params, signal, sessionId);
  const evaluate = async (expression: string) => {
    const reply = fields(
      await command("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      }),
    );
    assert.equal(
      reply.exceptionDetails,
      undefined,
      JSON.stringify(reply.exceptionDetails),
    );
    return fields(reply.result).value;
  };
  const key = async (name: keyof typeof keys) => {
    const fields = {
      key: name === "Space" ? " " : name,
      code: name,
      windowsVirtualKeyCode: keys[name],
    };
    const text = name === "Enter" ? "\r" : name === "Space" ? " " : undefined;
    await command(
      "Input.dispatchKeyEvent",
      text === undefined
        ? { ...fields, type: "rawKeyDown" }
        : { ...fields, type: "keyDown", text },
    );
    await command("Input.dispatchKeyEvent", { ...fields, type: "keyUp" });
  };
  const focused = async () => {
    const { nodes } = fields(await command("Accessibility.getFullAXTree"));
    return items(nodes)
      .map(fields)
      .filter(
        (node) =>
          node.ignored === false &&
          named(node.role) !== "RootWebArea" &&
          Array.isArray(node.properties) &&
          items(node.properties)
            .map(fields)
            .some(
              (property) =>
                property.name === "focused" && named(property.value) === true,
            ),
      )
      .map((node) => [named(node.role), named(node.name)]);
  };
  const focus = async (expected: Locator, why: string) => {
    let active = await focused();
    for (
      let index = 0;
      index < 25 &&
      (active[0]?.[0] !== expected[0] || active[0]?.[1] !== expected[1]);
      index++
    ) {
      await delay(20, undefined, { signal });
      active = await focused();
    }
    assert.deepEqual(active, [expected], why);
    report({ kind: "focus", event: why, role: expected[0], name: expected[1] });
  };
  const tabTo = async (expected: Locator) => {
    for (let index = 0; index < 24; index++) {
      const [current] = await focused();
      if (current?.[0] === expected[0] && current[1] === expected[1]) {
        await focus(expected, "Tab");
        return;
      }
      await key("Tab");
    }
    assert.deepEqual(await focused(), [expected], "Tab target");
  };
  const element = async (locator: Locator) => {
    const matches = (await browser.elements(signal)).filter(
      (node) => node.role === locator[0] && node.name === locator[1],
    );
    assert.equal(matches.length, 1, `Expected one ${locator.join(" ")}`);
    const match = matches[0];
    assert.ok(match?.node);
    return match.node;
  };
  const click = async (locator: Locator) =>
    browser.click(await element(locator), signal);
  const waitFor = async (
    condition: () => Promise<boolean> | boolean,
    witness: string,
  ) => {
    for (let attempts = 0; attempts < 80; attempts++) {
      if (await condition()) return;
      await delay(20, undefined, { signal });
    }
    assert.fail(witness);
  };
  const layout = async (expected: "compact" | "full") => {
    await waitFor(
      async () =>
        (await evaluate(
          'document.querySelector(".todo-shell")?.dataset.layout',
        )) === expected,
      `layout ${expected}`,
    );
    assert.equal(
      await evaluate(
        'getComputedStyle(document.querySelector(".shell-pane")).flexDirection',
      ),
      "column",
      "the shell pane stacks its regions",
    );
    assert.equal(
      await evaluate("document.documentElement.scrollWidth === innerWidth"),
      true,
      "the shell fits the viewport",
    );
  };
  const bounds = async () => {
    const next = ++serial;
    native.write(`bounds ${next}`);
    let line = "";
    await waitFor(() => {
      line =
        native.lines.find((item) =>
          item.includes(`"kind":"native-bounds","serial":${next},`),
        ) ?? "";
      return line.length > 0;
    }, "native bounds receipt");
    const receipt = fields(JSON.parse(line));
    return {
      bounds: fields(receipt.bounds),
      content: fields(receipt.content),
      focused: receipt.focused,
    };
  };
  const capturePage = async (name: string) => {
    await evaluate("document.fonts.ready.then(() => true)");
    await evaluate(
      "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))",
    );
    const previous = native.lines.filter((line) =>
      line.includes('"kind":"capture"'),
    ).length;
    native.write("capture");
    await waitFor(
      () =>
        native.lines.filter((line) => line.includes('"kind":"capture"'))
          .length > previous,
      "native capture",
    );
    await copyFile(
      join(native.home, "capture.png"),
      join(native.home, `${name}.png`),
    );
    report({ kind: "capture-saved", name });
  };
  const capture = async (name: string) => {
    await evaluate("document.fonts.ready.then(() => true)");
    assert.equal(
      await evaluate("document.documentElement.dataset.appearance"),
      name.endsWith("-dark") ? "dark" : "light",
      "Capture appearance matches its filename",
    );
    if (name.includes("-compact-")) {
      assert.equal(
        await evaluate(
          '(() => { const subline = document.querySelector(".shell-compact-label small"); return subline.textContent === "Work · 1 task" && subline.scrollWidth <= subline.clientWidth; })()',
        ),
        true,
        "Compact leaves the complete count visible",
      );
    }
    const copyGeometry = await evaluate(`(() => {
      const button = document.querySelector(".task-id-copy");
      const id = button?.previousElementSibling;
      const icon = button?.querySelector("svg");
      const label = button?.lastChild;
      if (!button || !id || !icon || !label) return null;
      const range = document.createRange();
      range.selectNodeContents(label);
      const buttonBox = button.getBoundingClientRect();
      const idBox = id.getBoundingClientRect();
      const iconBox = icon.getBoundingClientRect();
      const labelBox = range.getBoundingClientRect();
      const fits = (box) =>
        box.left >= buttonBox.left && box.right <= buttonBox.right &&
        box.top >= buttonBox.top && box.bottom <= buttonBox.bottom &&
        button.contains(document.elementFromPoint(
          (box.left + box.right) / 2, (box.top + box.bottom) / 2,
        ));
      return {
        hitArea: fits(iconBox) && fits(labelBox),
        idClear: idBox.right <= buttonBox.left || idBox.bottom <= buttonBox.top,
        buttonWidth: buttonBox.width,
        buttonHeight: buttonBox.height,
      };
    })()`);
    const geometry = fields(copyGeometry);
    assert.equal(
      geometry.hitArea,
      true,
      "Copy icon and label are inside the clickable bounds",
    );
    assert.equal(geometry.idClear, true, "Copy does not overlap the Task id");
    assert.equal(geometry.buttonHeight, 28, "Copy has the 28px control height");
    report({ kind: "copy-geometry", name, ...geometry });
    await capturePage(name);
  };
  const appearance = async (wanted: "light" | "dark") => {
    const name = wanted === "light" ? "Light appearance" : "Dark appearance";
    await click(radio(name));
    const palette = await evaluate(
      "getComputedStyle(document.body).backgroundColor",
    );
    assert.equal(
      palette,
      wanted === "light" ? "oklch(1 0 0)" : "oklch(0.145 0.008 326)",
      `${wanted} canvas`,
    );
    report({ kind: "appearance", wanted, palette });
  };
  const taskId = "c5c56f8d-a1cf-461b-bd5a-0ebc9a026bcb";
  const copy = button(`Copy Task id ${taskId}`);
  const copyTaskId = async (status: string) => {
    await element(["StaticText", taskId]);
    await tabTo(copy);
    await key("Space");
    await waitFor(
      async () =>
        (await browser.elements(signal)).some(
          (node) => node.role === "StaticText" && node.name === status,
        ),
      status,
    );
  };

  await layout("full");
  const initial = await bounds();
  assert.equal(initial.focused, true);
  assert.ok(
    typeof initial.content.width === "number" && initial.content.width >= 960,
  );
  report({ kind: "wide-initial", ...initial });
  await element(["navigation", "Planning views"]);
  assert.equal(
    await evaluate(
      'getComputedStyle(document.querySelector("nav")).flexDirection',
    ),
    "column",
    "sidebar views stack",
  );
  await tabTo(button(fixture ? "Inbox 0" : "Inbox"));
  await key("Enter");
  await focus(heading("Inbox"), "Enter Inbox");
  await tabTo(button("Settings"));
  await key("Enter");
  await focus(heading("Settings"), "Enter Settings");
  await appearance("light");
  await click(button(fixture ? "Today 1" : "Today"));
  if (fixture) await capture("m44-wide-light");

  await tabTo(button("Settings"));
  await key("Enter");
  await tabTo(radio("Light appearance"));
  await key("ArrowRight");
  await focus(radio("Dark appearance"), "Appearance ArrowRight");
  assert.equal(
    await evaluate("document.documentElement.dataset.appearance"),
    "dark",
    "Appearance ArrowRight changes the palette",
  );
  await click(button(fixture ? "Today 1" : "Today"));
  if (fixture) await capture("m44-wide-dark");

  await tabTo(button("Compact mode"));
  await key("Enter");
  await layout("compact");
  if (fixture)
    assert.equal(
      await evaluate(
        'document.querySelector(".shell-compact-label small")?.textContent',
      ),
      "Work · 1 task",
    );
  await focus(button("Navigate tasks"), "Compact enter");
  const sized = await bounds();
  assert.deepEqual(
    [sized.content.width, sized.content.height, sized.focused],
    [393, 426, true],
  );
  report({ kind: "native-compact", ...sized });
  await key("Enter");
  await element(["menu", "Navigate tasks"]);
  await focus(["menuitemradio", "All tasks"], "Enter Navigate tasks");
  await key("ArrowDown");
  await focus(["menuitemradio", "Today"], "Navigate ArrowDown");
  await key("Escape");
  await focus(button("Navigate tasks"), "Navigate Escape");
  if (fixture) {
    await capture("m44-compact-dark");
    await copyTaskId("Task id copied");
    await tabTo(button("Navigate tasks"));
    await key("Enter");
    await click(["menuitemradio", "Scheduled"]);
    await focus(heading("Scheduled"), "Select Scheduled in Compact");
    await tabTo(button("Navigate tasks"));
    await key("Enter");
    await element(["menuitemradio", "Scheduled"]);
    const geometry = fields(
      await evaluate(`(() => {
      const label = document.querySelector(".shell-compact-label");
      const title = label.querySelector("strong");
      const subline = label.querySelector("small");
      const chevron = label.nextElementSibling.getBoundingClientRect();
      const selected = document.querySelector('[role="menuitemradio"][aria-checked="true"]');
      const icon = selected.querySelector("svg").getBoundingClientRect();
      const text = selected.querySelector("span").getBoundingClientRect();
      const check = selected.querySelector('[data-slot="menu-item-indicator"]').getBoundingClientRect();
      const row = selected.getBoundingClientRect();
      return {
        title: title.textContent,
        subline: subline.textContent,
        titleWidth: title.clientWidth,
        titleContentWidth: title.scrollWidth,
        sublineWidth: subline.clientWidth,
        sublineContentWidth: subline.scrollWidth,
        textClearsChevron: label.getBoundingClientRect().right <= chevron.left,
        item: selected.textContent,
        iconRight: icon.right,
        labelRight: text.right,
        checkLeft: check.left,
        checkRight: check.right,
        rowRight: row.right,
        checkSeparate: icon.right <= text.left && text.right <= check.left &&
          check.right <= row.right && check.width > 0
      };
    })()`),
    );
    assert.equal(geometry.title, "Scheduled");
    assert.equal(geometry.subline, "Work · 1 task");
    assert.equal(
      geometry.titleWidth,
      geometry.titleContentWidth,
      "Scheduled fits",
    );
    assert.equal(
      geometry.sublineWidth,
      geometry.sublineContentWidth,
      "Profile and count fit",
    );
    assert.equal(geometry.textClearsChevron, true, "Text clears the chevrons");
    assert.equal(geometry.item, "Scheduled");
    assert.equal(
      geometry.checkSeparate,
      true,
      "Selected check has its own space",
    );
    report({ kind: "compact-navigation-geometry", ...geometry });
    await capturePage("m44-compact-navigation");
    await key("Escape");
    await focus(button("Navigate tasks"), "Scheduled navigation Escape");
  }

  await key("Enter");
  await key("Home");
  await key("ArrowDown");
  await key("ArrowDown");
  await focus(["menuitemradio", "Overdue"], "Navigate to Overdue");
  await key("Enter");
  await focus(heading("Overdue"), "Enter Overdue");
  if (fixture)
    assert.equal(
      await evaluate(
        'document.querySelector(".shell-compact-label small")?.textContent',
      ),
      "Work · 0 tasks",
    );
  await element(heading("Overdue"));
  await click(button("Navigate tasks"));
  await click(["menuitem", "Settings"]);
  await focus(heading("Settings"), "Compact Settings");
  await appearance("light");
  await click(button("Back to tasks"));
  await focus(button("Navigate tasks"), "Back to tasks");
  if (fixture) {
    await key("Enter");
    await click(["menuitemradio", "Today"]);
    await capture("m44-compact-light");
    await tabTo(button("Navigate tasks"));
  }
  await key("Enter");
  await element(["menuitem", "Expand window"]);
  await key("End");
  await focus(["menuitem", "Expand window"], "Navigate End");
  await key("Enter");
  await layout("full");
  await focus(button("Compact mode"), "Expand window");
  assert.deepEqual(await bounds(), initial, "restore original bounds");

  native.write("resize-wide");
  await waitFor(
    async () => (await bounds()).content.width === 1024,
    "manual wider geometry",
  );
  const wide = await bounds();
  await click(button(fixture ? "Today 1" : "Today"));
  await tabTo(button("Compact mode"));
  native.write("resize-narrow");
  await layout("compact");
  await focus(button("Navigate tasks"), "Manual narrow resize");
  assert.equal((await bounds()).content.width, 393);
  await key("Enter");
  await key("End");
  await key("Enter");
  await layout("full");
  await focus(button("Compact mode"), "Expand after manual resize");
  assert.deepEqual(await bounds(), wide, "restore resized bounds");
  report({ kind: "restored-native-bounds", initial, wide });

  if (fixture) {
    await copyTaskId("Task id copied");
    await click(button("Settings"));
    await click(button("Refuse fixture copy"));
    await click(button("Today 1"));
    await copyTaskId("Could not copy Task id");
    await click(button("Settings"));
    assert.equal(
      await evaluate(
        'document.body.textContent.includes("fixture-hidden-value")',
      ),
      false,
      "Hidden value begins concealed",
    );
    const reveal = ["switch", "Reveal Fixture value"] as const;
    await tabTo(reveal);
    await key("Space");
    await element(["StaticText", "fixture-hidden-value"]);
    await click(button("Replace fixture value"));
    assert.equal(
      await evaluate(
        'document.body.textContent.includes("fixture-hidden-replacement")',
      ),
      false,
      "Replacement begins concealed",
    );
    await click(reveal);
    await element(["StaticText", "fixture-hidden-replacement"]);
    await click(reveal);
    assert.equal(
      await evaluate(
        'document.body.textContent.includes("fixture-hidden-replacement")',
      ),
      false,
    );
    const labels = await evaluate(
      'window.shellProof.agent.snapshot().filter(entry => !entry.offPage && entry.component !== "more").map(entry => entry.label)',
    );
    assert.ok(
      Array.isArray(labels) &&
        labels.every((label) => typeof label === "string" && label.length > 0),
      JSON.stringify(labels),
    );
    assert.ok(
      labels.includes("Appearance") && labels.includes("Reveal Fixture value"),
      JSON.stringify(labels),
    );
    const acted = await evaluate(
      'window.shellProof.agent.act({ steps: [{ ref: "Reveal Fixture value", action: "toggle" }] }).then(result => ({ ok: result.ok, error: result.error?.message }))',
    );
    assert.deepEqual(acted, { ok: true }, "Agent reveals Fixture value");
    await element(["StaticText", "fixture-hidden-replacement"]);
    const observations = await evaluate("window.shellProof.events");
    assert.ok(Array.isArray(observations));
    const events = observations.map(fields);
    for (const subtype of [
      "viewSwitch",
      "openSettings",
      "closeSettings",
      "theme",
      "toggleCompact",
      "copyTaskId",
    ]) {
      const inputs = events.filter(
        (event) =>
          event.name === "ui.input.observed" &&
          fields(event.category).subtype === subtype,
      );
      assert.ok(inputs.length > 0, `Missing input Span for ${subtype}`);
      for (const input of inputs) {
        const rendered = events.filter(
          (event) =>
            event.name === "ui.result.committed" &&
            event.trace_id === input.trace_id,
        );
        assert.equal(rendered.length, 1, `Rendered result for ${subtype}`);
        assert.equal(rendered[0]?.render_stage, "layout_complete", subtype);
      }
    }
    report({ kind: "observations", observations });
  }
}
