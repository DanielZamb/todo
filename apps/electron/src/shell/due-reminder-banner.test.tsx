import { expect, it } from "@effect/vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import { DesktopApp, type DesktopSession } from "../App.tsx";
import { DueReminderBanner } from "./due-reminder-banner.tsx";
import {
  createNotificationControllerState,
  type NotificationUiState,
} from "./notification-state.ts";
import type { NotificationSettingsController } from "./use-notifications.ts";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useSyncExternalStore: (
      _subscribe: unknown,
      getSnapshot: () => unknown,
      _getServerSnapshot?: () => unknown,
    ) => getSnapshot(),
  };
});

function makeController(
  state: NotificationUiState,
  overrides?: Partial<NotificationSettingsController>,
): NotificationSettingsController {
  return {
    state,
    setEnabled: async () => {},
    sendTest: async () => {},
    openNotification: async () => {},
    dismissActiveReminder: () => {},
    ...overrides,
  };
}

function findElementByTestId(
  node: ReactNode,
  testId: string,
): ReactElement<Record<string, unknown>> | undefined {
  if (node === null || node === undefined || typeof node === "boolean") {
    return undefined;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElementByTestId(child, testId);
      if (hit) return hit;
    }
    return undefined;
  }
  if (!isValidElement(node)) return undefined;
  const props = node.props as Record<string, unknown>;
  if (props["data-testid"] === testId) {
    return node as ReactElement<Record<string, unknown>>;
  }
  return findElementByTestId(props.children as ReactNode, testId);
}

const sampleActiveReminder = {
  id: "rem-42",
  kind: "reminder" as const,
  title: "Pay quarterly taxes",
  body: "Due now · Work",
  profileId: "work",
  profileName: "Work",
  taskId: "task-42",
  seq: 42,
  generation: "initial",
};

it("renders nothing when activeReminder is absent and renders live due-reminder banner when present", () => {
  const emptyHtml = renderToStaticMarkup(
    <DueReminderBanner
      controller={makeController({
        hostAvailable: true,
        busy: false,
        status: { enabled: true, supported: true, permission: "granted" },
        recent: [],
      })}
    />,
  );
  expect(emptyHtml).toBe("");

  const liveHtml = renderToStaticMarkup(
    <DueReminderBanner
      controller={makeController({
        hostAvailable: true,
        busy: false,
        status: { enabled: true, supported: true, permission: "granted" },
        activeReminder: sampleActiveReminder,
        recent: [sampleActiveReminder],
      })}
    />,
  );
  expect(liveHtml).toContain('data-testid="due-reminder-banner"');
  expect(liveHtml).toContain('role="status"');
  expect(liveHtml).toContain('aria-live="polite"');
  expect(liveHtml).toContain('data-testid="due-reminder-banner-title"');
  expect(liveHtml).toContain("Pay quarterly taxes");
  expect(liveHtml).toContain('data-testid="due-reminder-banner-body"');
  expect(liveHtml).toContain("Due now · Work");
  expect(liveHtml).toContain('data-testid="due-reminder-banner-open"');
  expect(liveHtml).toContain("Open task");
  expect(liveHtml).toContain('data-testid="due-reminder-banner-dismiss"');
  expect(liveHtml).toContain("Dismiss");

  const nonNavigableHtml = renderToStaticMarkup(
    <DueReminderBanner
      controller={makeController({
        hostAvailable: true,
        busy: false,
        status: { enabled: true, supported: true, permission: "granted" },
        activeReminder: {
          id: "test-1",
          kind: "test",
          title: "Todo reminder test",
          body: "Notifications are enabled for Work.",
        },
        recent: [],
      })}
    />,
  );
  expect(nonNavigableHtml).toContain('data-testid="due-reminder-banner"');
  expect(nonNavigableHtml).not.toContain(
    'data-testid="due-reminder-banner-open"',
  );
  expect(nonNavigableHtml).toContain(
    'data-testid="due-reminder-banner-dismiss"',
  );
});

it("wires Open task navigation and Dismiss callbacks against NotificationSettingsController", async () => {
  const navigated: Array<{ profileId: string; taskId: string }> = [];
  let focuses = 0;

  const bridge: Pick<DesktopBridge, "notifications"> = {
    notifications: {
      status: async () => ({
        enabled: true,
        supported: true,
        permission: "granted",
      }),
      setEnabled: async (next) => ({
        enabled: next,
        supported: true,
        permission: next ? "granted" : "denied",
      }),
      showReminder: async (input) => ({
        kind: "shown",
        id: `rem-${input.seq}`,
      }),
      showTest: async () => ({ kind: "shown", id: "test-1" }),
      clear: async () => {},
      focus: async () => {
        focuses++;
      },
      onOpened: () => () => {},
      onStatusChanged: () => () => {},
    },
  };

  const stateController = createNotificationControllerState({
    bridge,
    isCompact: () => false,
    onNavigateToTask: (profileId, taskId) => {
      navigated.push({ profileId, taskId });
      return "same-profile";
    },
  });

  await stateController.handleReminder(
    {
      seq: 42,
      generation: "initial",
      profileId: "work" as never,
      taskId: "task-42" as never,
      dueAt: "2026-11-24T12:00:00.000Z",
      title: "Pay quarterly taxes",
    },
    "Work",
  );
  expect(stateController.getState().activeReminder?.id).toBe("rem-42");

  const makeFacade = (): NotificationSettingsController => ({
    state: stateController.getState(),
    setEnabled: (next, event) => stateController.setEnabled(next, event),
    sendTest: (profileName, event) =>
      stateController.sendTest(profileName, event),
    openNotification: (item, event) =>
      stateController.openNotification(item, event),
    dismissActiveReminder: () => stateController.dismissActiveReminder(),
  });

  // Dismiss action clears activeReminder.
  const dismissTree = DueReminderBanner({ controller: makeFacade() });
  const dismissButton = findElementByTestId(
    dismissTree,
    "due-reminder-banner-dismiss",
  );
  expect(dismissButton).toBeDefined();
  (dismissButton?.props.onClick as (() => void) | undefined)?.();
  expect(stateController.getState().activeReminder).toBeUndefined();

  // Re-deliver reminder, then trigger Open task -> focuses window, navigates, and clears activeReminder.
  await stateController.handleReminder(
    {
      seq: 43,
      generation: "initial",
      profileId: "work" as never,
      taskId: "task-43" as never,
      dueAt: "2026-11-24T12:05:00.000Z",
      title: "Call dentist",
    },
    "Work",
  );
  const openTree = DueReminderBanner({ controller: makeFacade() });
  const openButton = findElementByTestId(openTree, "due-reminder-banner-open");
  expect(openButton).toBeDefined();
  const fakeClick = new Event("click");
  await (
    openButton?.props.onClick as
      | ((event: { nativeEvent: Event }) => Promise<void> | void)
      | undefined
  )?.({ nativeEvent: fakeClick });

  expect(focuses).toBe(1);
  expect(navigated).toEqual([{ profileId: "work", taskId: "task-43" }]);
  expect(stateController.getState().activeReminder).toBeUndefined();
});

it("defines due-reminder-banner styles in notification-settings.css using only valid index.css tokens", async () => {
  const loadText = async (path: string) =>
    await (await fetch(new URL(path, import.meta.url))).text();

  const indexCss = await loadText("../index.css");
  const settingsCss = await loadText("./notification-settings.css");
  const bannerTsx = await loadText("./due-reminder-banner.tsx");

  const definedTokens = new Set(
    [...indexCss.matchAll(/--([a-z0-9-]+)\s*:/giu)].map((m) => `--${m[1]}`),
  );
  const usedTokens = new Set(
    [...settingsCss.matchAll(/var\(\s*(--[a-z0-9-]+)/giu)].map((m) => m[1]),
  );

  expect(usedTokens.size).toBeGreaterThan(0);
  expect([...usedTokens].filter((t) => !definedTokens.has(t))).toEqual([]);
  expect(settingsCss).not.toMatch(/--(?:tint-)?warning|--popover/u);
  expect(settingsCss).toContain(".due-reminder-banner");
  expect(bannerTsx).not.toMatch(
    /role="(?:dialog|tablist|tab|tabpanel|switch|menu|listbox|toolbar|tree)"/u,
  );
});

it("mounts DueReminderBanner with the live notifications controller in DesktopApp", async () => {
  const loadText = async (path: string) =>
    await (await fetch(new URL(path, import.meta.url))).text();
  const appTsx = await loadText("../App.tsx");
  expect(appTsx).toContain(
    'import { DueReminderBanner } from "./shell/due-reminder-banner.tsx";',
  );
  expect(appTsx).toContain("<DueReminderBanner controller={notifications} />");

  const fakeSession = {
    subscribe: () => () => {},
    getView: () => ({ kind: "starting" as const }),
    takeReceipt: () => undefined,
    restore: async () => {},
    close: () => {},
    pollRemindersForRange: async () => [],
  } as unknown as DesktopSession;
  const fakeBridge = {
    setCompact: async () => {},
  } as unknown as DesktopBridge;
  const html = renderToStaticMarkup(
    <DesktopApp bridge={fakeBridge} session={fakeSession} />,
  );
  expect(html).toContain("Checking for a saved credential");
});
