import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Format } from "./output.ts";

export type DesktopOtherProfileDraft = {
  readonly profileId: string;
  readonly profileName: string;
  readonly hasQuickAddDraft: boolean;
  readonly editorDraftCount: number;
};

const DESKTOP_APP_DIR = "todo-v2";
const DESKTOP_STATE_FILE = "state.json";
const DESKTOP_STATE_VERSION = 1;
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const SUPPRESSED_COMMAND_PREFIXES = [
  "schema",
  "man",
  "completion",
  "config",
  "server",
  "profiler",
  "init",
  "remote",
] as const;

const BARE_GROUP_COMMANDS = new Set([
  "review",
  "sync",
  "profile",
  "snapshot",
  "token",
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeLabel(value: string): string {
  let out = "";
  let inSpace = false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      if (!inSpace && out.length > 0) {
        out += " ";
        inSpace = true;
      }
      continue;
    }
    inSpace = false;
    out += value[i];
  }
  return out.trim();
}

function countValidEditorDrafts(raw: unknown): number {
  if (!isPlainRecord(raw)) return 0;
  let count = 0;
  for (const [key, entry] of Object.entries(raw)) {
    if (UNSAFE_KEYS.has(key) || !isPlainRecord(entry)) continue;
    if (
      typeof entry.taskId === "string" &&
      entry.taskId.trim().length > 0 &&
      typeof entry.title === "string"
    ) {
      count += 1;
    }
  }
  return count;
}

function extractProfileName(
  entry: Record<string, unknown>,
): string | undefined {
  const cursorState = entry.cursorState;
  if (!isPlainRecord(cursorState)) return undefined;
  const materializedView = cursorState.materializedView;
  if (!isPlainRecord(materializedView)) return undefined;
  const catalog = materializedView.catalog;
  if (!isPlainRecord(catalog)) return undefined;
  const profile = catalog.profile;
  if (!isPlainRecord(profile) || typeof profile.name !== "string") {
    return undefined;
  }
  const clean = sanitizeLabel(profile.name);
  return clean.length > 0 ? clean : undefined;
}

/** Resolves the Electron desktop `state.json` path without touching disk. */
export function resolveDesktopStatePath({
  home,
  env = process.env,
}: {
  readonly home: string;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
}): string {
  const override = env.TODO_DESKTOP_USER_DATA?.trim();
  if (override && override.length > 0) {
    return join(override, DESKTOP_STATE_FILE);
  }
  return join(
    home,
    "Library",
    "Application Support",
    DESKTOP_APP_DIR,
    DESKTOP_STATE_FILE,
  );
}

/** Reads Electron's `state.json` strictly read-only and returns other Profiles with unsaved drafts. */
export function readDesktopOtherProfileDrafts({
  home,
  currentProfile,
  env,
}: {
  readonly home: string;
  readonly currentProfile: string;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
}): readonly DesktopOtherProfileDraft[] {
  let raw: string;
  try {
    raw = readFileSync(resolveDesktopStatePath({ home, env }), "utf8");
  } catch {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  if (
    !isPlainRecord(parsed) ||
    parsed.version !== DESKTOP_STATE_VERSION ||
    !isPlainRecord(parsed.profiles)
  ) {
    return [];
  }

  const normalizedCurrent = currentProfile.trim().toLowerCase();
  const drafts: DesktopOtherProfileDraft[] = [];

  for (const [profileId, entry] of Object.entries(parsed.profiles)) {
    if (UNSAFE_KEYS.has(profileId) || !isPlainRecord(entry)) continue;
    const hasQuickAddDraft =
      typeof entry.quickAddDraft === "string" &&
      entry.quickAddDraft.trim().length > 0;
    const editorDraftCount = countValidEditorDrafts(entry.editorDrafts);
    if (!hasQuickAddDraft && editorDraftCount === 0) continue;

    const cleanId = sanitizeLabel(profileId) || profileId.trim();
    const profileName = extractProfileName(entry) ?? cleanId;
    if (
      normalizedCurrent.length > 0 &&
      (profileId.trim().toLowerCase() === normalizedCurrent ||
        profileName.trim().toLowerCase() === normalizedCurrent)
    ) {
      continue;
    }

    drafts.push({
      profileId,
      profileName,
      hasQuickAddDraft,
      editorDraftCount,
    });
  }

  return drafts.sort((a, b) => a.profileId.localeCompare(b.profileId));
}

/** Formats a single-line human-readable stderr notice for unsaved drafts in other desktop Profiles. */
export function formatDesktopDraftHint(
  drafts: readonly Pick<DesktopOtherProfileDraft, "profileName">[],
): string | undefined {
  const [first] = drafts;
  if (!first) return undefined;
  if (drafts.length === 1) {
    return `Note: Unsaved desktop draft in Profile ${JSON.stringify(first.profileName)}.\n`;
  }
  return `Note: Unsaved desktop drafts in other Profiles: ${drafts.map((d) => d.profileName).join(", ")}.\n`;
}

/** Returns true only when emitting a human stderr hint is safe (never JSON, help, meta, or mermaid). */
export function shouldEmitDesktopDraftHint({
  command,
  format,
  help,
  humanHelp,
  graphMermaid,
}: {
  readonly command: string | undefined;
  readonly format: Format;
  readonly help: boolean;
  readonly humanHelp: boolean;
  readonly graphMermaid: boolean;
}): boolean {
  if (format === "json") return false;
  if (format !== "md" && format !== "table") return false;
  if (help || humanHelp || graphMermaid || !command) return false;
  for (const prefix of SUPPRESSED_COMMAND_PREFIXES) {
    if (command === prefix || command.startsWith(`${prefix}.`)) return false;
  }
  if (BARE_GROUP_COMMANDS.has(command)) return false;
  return true;
}

/** Reads Electron `state.json` strictly read-only and returns the single-line stderr hint, if any. */
export function readDesktopDraftHint(input: {
  readonly home: string;
  readonly currentProfile: string;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
}): string | undefined {
  return formatDesktopDraftHint(readDesktopOtherProfileDrafts(input));
}
