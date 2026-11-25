import { isAbsolute, normalize } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Schema } from "effect";
import {
  type ElectronSession,
  electronDriver,
} from "../../../src/electron/driver.ts";
import type { Scenario } from "../../../src/scenario.ts";
import {
  runScenario,
  type ScenarioDriver,
  type ScenarioResult,
} from "../../../src/scenario-runner.ts";
import { M69_WAVE2_AREAS, type M69AreaId } from "./scenarios.ts";

export const FORBIDDEN_M69_PORTS: ReadonlySet<number> = new Set([4310, 14310]);

export type M69RunConfig = {
  readonly cliBin?: string | undefined;
  readonly serverBin: string;
  readonly electronBin: string;
  readonly distDir: string;
  readonly scratchHome: string;
  readonly port: number;
};

export type DesktopShellCheckInput =
  | {
      readonly kind: "assert-desktop-shell";
      readonly action: "open-file";
      readonly extension: string;
      readonly name: string;
      readonly obsidianInstalled: boolean;
    }
  | {
      readonly kind: "assert-desktop-shell";
      readonly action: "open-link";
      readonly url: string;
    }
  | {
      readonly kind: "assert-desktop-shell";
      readonly action: "reveal-file";
      readonly extension: string;
      readonly name: string;
    }
  | {
      readonly kind: "assert-desktop-shell";
      readonly action: "refuse-unsafe";
      readonly extension: string;
      readonly name: string;
    }
  | {
      readonly kind: "assert-desktop-shell";
      readonly action: "reveal-snapshot";
    };

export type DesktopShellCheckResult = {
  readonly kind: "assert-desktop-shell";
  readonly action: DesktopShellCheckInput["action"];
  readonly target:
    | "md.obsidian"
    | "system-default"
    | "external-browser"
    | "finder"
    | "none";
  readonly ok: boolean;
};

const SecretLeakInput = Schema.Struct({
  kind: Schema.Literal("assert-no-secret-leak"),
  prefix: Schema.NonEmptyString,
});

const CaptureLayoutInput = Schema.Struct({
  kind: Schema.Literal("capture-layout"),
  area: Schema.NonEmptyString,
  viewport: Schema.Literals(["wide", "compact"]),
});

const DesktopShellInputSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("assert-desktop-shell"),
    action: Schema.Literal("open-file"),
    extension: Schema.NonEmptyString,
    name: Schema.NonEmptyString,
    obsidianInstalled: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("assert-desktop-shell"),
    action: Schema.Literal("open-link"),
    url: Schema.NonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal("assert-desktop-shell"),
    action: Schema.Literal("reveal-file"),
    extension: Schema.NonEmptyString,
    name: Schema.NonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal("assert-desktop-shell"),
    action: Schema.Literal("refuse-unsafe"),
    extension: Schema.NonEmptyString,
    name: Schema.NonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal("assert-desktop-shell"),
    action: Schema.Literal("reveal-snapshot"),
  }),
]);

const SwitchWindowInput = Schema.Struct({
  kind: Schema.Literal("switch-window"),
  target: Schema.Literals(["main", "diagnostics"]),
});

const ClickNthInput = Schema.Struct({
  kind: Schema.Literal("click-nth"),
  role: Schema.NonEmptyString,
  name: Schema.String,
  index: Schema.Int,
});

const WaitAbsentInput = Schema.Struct({
  kind: Schema.Literal("wait-absent"),
  role: Schema.NonEmptyString,
  name: Schema.String,
});

const decodeDesktopShell = Schema.decodeUnknownSync(DesktopShellInputSchema);
const decodeSecretLeak = Schema.decodeUnknownSync(SecretLeakInput);
const decodeCaptureLayout = Schema.decodeUnknownSync(CaptureLayoutInput);
const decodeSwitchWindow = Schema.decodeUnknownSync(SwitchWindowInput);
const decodeClickNth = Schema.decodeUnknownSync(ClickNthInput);
const decodeWaitAbsent = Schema.decodeUnknownSync(WaitAbsentInput);

function hasProtectedTodoFolder(candidatePath: string): boolean {
  const segments = normalize(candidatePath).split("/");
  return segments.some(
    (segment) => segment === ".todo" || segment.startsWith(".todo-cli"),
  );
}

/**
 * Validates that an M6-9 packaged run uses isolated scratch paths and never touches
 * ports 4310 / 14310 or real `.todo` / `.todo-cli` folders.
 */
export function validateM69Config(config: M69RunConfig): M69RunConfig {
  if (
    !Number.isInteger(config.port) ||
    config.port < 0 ||
    config.port > 65535
  ) {
    throw new Error(`Invalid M6-9 port: ${String(config.port)}`);
  }
  if (FORBIDDEN_M69_PORTS.has(config.port)) {
    throw new Error(
      `Refusing forbidden live/lease port ${config.port} for M6-9 Electron run.`,
    );
  }
  for (const [label, pathValue] of [
    ["cliBin", config.cliBin],
    ["serverBin", config.serverBin],
    ["electronBin", config.electronBin],
    ["distDir", config.distDir],
    ["scratchHome", config.scratchHome],
  ] as const) {
    if (
      pathValue !== undefined &&
      (!isAbsolute(pathValue) || pathValue.includes("\0"))
    ) {
      throw new Error(`M6-9 ${label} must be an absolute path: ${pathValue}`);
    }
  }
  if (hasProtectedTodoFolder(config.scratchHome)) {
    throw new Error(
      `Refusing M6-9 scratchHome referencing protected Todo folder: ${config.scratchHome}`,
    );
  }
  return config;
}

export type M69DriverHooks = {
  readonly waitMs?: number | undefined;
  readonly checkDesktopShell: (
    check: DesktopShellCheckInput,
    signal: AbortSignal,
  ) => Promise<DesktopShellCheckResult>;
  readonly onCaptureLayout?:
    | ((area: string, viewport: "wide" | "compact") => Promise<void> | void)
    | undefined;
  readonly resolveWindow?:
    | ((
        target: "main" | "diagnostics",
        signal: AbortSignal,
      ) => Promise<ElectronSession["window"]>)
    | undefined;
};

/**
 * Combines the role/name Chromium accessibility driver with Wave 2 boundary checks:
 * desktop shell `md.obsidian`/Finder routing, masked token disclosure, layout captures,
 * and dedicated BrowserWindow switching for `P2 c2a76fe3`.
 */
export function createM69ScenarioDriver(
  hooks: M69DriverHooks,
): ScenarioDriver<ElectronSession> {
  const baseDriver = electronDriver(hooks.waitMs ?? 6_000);
  let activeWindow: ElectronSession["window"] | undefined;

  return async (context) => {
    const raw = context.input;
    const kind =
      raw && typeof raw === "object" && "kind" in raw
        ? (raw as { readonly kind: unknown }).kind
        : undefined;

    if (kind === "assert-desktop-shell") {
      const check = decodeDesktopShell(raw);
      return await hooks.checkDesktopShell(check, context.signal);
    }

    if (kind === "switch-window") {
      const { target } = decodeSwitchWindow(raw);
      if (hooks.resolveWindow) {
        activeWindow = await hooks.resolveWindow(target, context.signal);
      } else {
        activeWindow = context.session.window;
      }
      return { kind: "switch-window", target };
    }

    const window = activeWindow ?? context.session.window;

    if (kind === "assert-no-secret-leak") {
      const { prefix } = decodeSecretLeak(raw);
      const snapshot = await window.elements(context.signal);
      let leaked = false;
      for (const element of snapshot) {
        if (element.name.includes(prefix)) leaked = true;
        if (
          typeof element.value === "string" &&
          element.value.includes(prefix)
        ) {
          leaked = true;
        }
      }
      return { kind: "assert-no-secret-leak", prefix, leaked };
    }

    if (kind === "capture-layout") {
      const { area, viewport } = decodeCaptureLayout(raw);
      await hooks.onCaptureLayout?.(area, viewport);
      return { kind: "capture-layout", area, viewport };
    }

    const waitMs = hooks.waitMs ?? 6_000;
    if (kind === "click-nth") {
      const { role, name, index } = decodeClickNth(raw);
      const deadline = performance.now() + waitMs;
      while (true) {
        const matches = (await window.elements(context.signal)).filter(
          (element) => element.role === role && element.name === name,
        );
        const picked = matches[index];
        if (picked?.node !== undefined) {
          await window.click(picked.node, context.signal);
          return { kind: "click-nth", role, name, index };
        }
        if (performance.now() >= deadline) {
          throw new Error(
            `Missing role "${role}" and name "${name}" at index ${index} (found ${matches.length})`,
          );
        }
        await delay(20, undefined, { signal: context.signal });
      }
    }

    if (kind === "wait-absent") {
      const { role, name } = decodeWaitAbsent(raw);
      const deadline = performance.now() + waitMs;
      while (true) {
        const present = (await window.elements(context.signal)).some(
          (element) => element.role === role && element.name === name,
        );
        if (!present) return { kind: "wait-absent", role, name };
        if (performance.now() >= deadline) {
          throw new Error(
            `Timed out waiting for role "${role}" and name "${name}" to disappear`,
          );
        }
        await delay(20, undefined, { signal: context.signal });
      }
    }

    return await baseDriver({ ...context, session: { window } });
  };
}

export type M69AreaResult = {
  readonly areaId: M69AreaId;
  readonly title: string;
  readonly result: ScenarioResult;
};

export async function runM69ScenarioSuite(
  scenarios: ReadonlyMap<M69AreaId, Scenario>,
  options: {
    readonly signal?: AbortSignal | undefined;
    readonly withSession: <A>(
      use: (session: ElectronSession) => Promise<A>,
      signal: AbortSignal,
    ) => Promise<A>;
    readonly driver: ScenarioDriver<ElectronSession>;
  },
): Promise<readonly M69AreaResult[]> {
  const results: M69AreaResult[] = [];
  for (const area of M69_WAVE2_AREAS) {
    const scenario = scenarios.get(area.id);
    if (!scenario) continue;
    const result = await runScenario(scenario, {
      withSession: options.withSession,
      drivers: { electron: options.driver },
      ...(options.signal ? { signal: options.signal } : {}),
    });
    results.push({ areaId: area.id, title: area.title, result });
  }
  if (results.length === 0) {
    throw new Error("Expected at least one M6-9 Scenario to run.");
  }
  return results;
}
