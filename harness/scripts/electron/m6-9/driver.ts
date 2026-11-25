import { isAbsolute, normalize } from "node:path";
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

const decodeDesktopShell = Schema.decodeUnknownSync(DesktopShellInputSchema);
const decodeSecretLeak = Schema.decodeUnknownSync(SecretLeakInput);
const decodeCaptureLayout = Schema.decodeUnknownSync(CaptureLayoutInput);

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
};

/**
 * Combines the role/name Chromium accessibility driver with Wave 2 boundary checks:
 * desktop shell `md.obsidian`/Finder routing, masked token disclosure, and layout captures.
 */
export function createM69ScenarioDriver(
  hooks: M69DriverHooks,
): ScenarioDriver<ElectronSession> {
  const baseDriver = electronDriver(hooks.waitMs ?? 6_000);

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

    if (kind === "assert-no-secret-leak") {
      const { prefix } = decodeSecretLeak(raw);
      const snapshot = await context.session.window.elements(context.signal);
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

    return await baseDriver(context);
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
