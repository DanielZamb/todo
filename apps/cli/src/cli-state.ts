import { chmodSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makePrivateDirectory, replaceFile } from "@todo/private-files";
import { invalidArgs } from "./output.ts";

export const CLI_STATE_FILE = "cli-state.json";

export type CliState = {
  readonly active_profile: string | null;
};

const MAX_PROFILE_NAME_LENGTH = 128;
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function validateProfileNameOrNull(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_PROFILE_NAME_LENGTH ||
    hasControlChar(trimmed) ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed === "." ||
    trimmed === ".." ||
    UNSAFE_KEYS.has(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

/** Validates a CLI Profile selector name before persisting to `cli-state.json`. */
export function validateActiveProfileName(name: string): string {
  const valid = validateProfileNameOrNull(name);
  if (typeof valid !== "string") {
    throw invalidArgs(
      "Profile name must be 1–128 non-control characters and not '.', '..', '/', '\\', or reserved.",
    );
  }
  return valid;
}

/** Reads `<configDir>/cli-state.json` strictly read-only, falling back cleanly on missing or invalid JSON. */
export function readCliState(configDir: string): CliState {
  try {
    const raw = readFileSync(join(configDir, CLI_STATE_FILE), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return { active_profile: null };
    }
    const candidate = (parsed as { readonly active_profile?: unknown })
      .active_profile;
    const valid = validateProfileNameOrNull(candidate);
    return { active_profile: typeof valid === "string" ? valid : null };
  } catch {
    return { active_profile: null };
  }
}

/** Resolves the effective CLI default Profile when `--profile` is omitted. */
export function resolveDefaultCliProfile(configDir: string): string {
  return readCliState(configDir).active_profile ?? "default";
}

function writeCliStateAtomic(configDir: string, state: CliState): CliState {
  makePrivateDirectory(configDir, { recursive: true });
  const targetPath = join(configDir, CLI_STATE_FILE);
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, {
      mode: 0o600,
    });
    chmodSync(tmpPath, 0o600);
    replaceFile(tmpPath, targetPath);
    return state;
  } catch (error) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // ignore cleanup failures
    }
    throw error;
  }
}

/** Validates and atomically persists `active_profile` to `0o600` `<configDir>/cli-state.json`. */
export function writeActiveProfile(configDir: string, name: string): CliState {
  const activeProfile = validateActiveProfileName(name);
  return writeCliStateAtomic(configDir, { active_profile: activeProfile });
}

/** Atomically clears `active_profile` in `0o600` `<configDir>/cli-state.json`. */
export function clearActiveProfile(configDir: string): CliState {
  return writeCliStateAtomic(configDir, { active_profile: null });
}
