import { randomUUID } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import type {
  Bootstrap,
  Cursor,
  DependencyEdge,
  GraphRow,
  ProfileCatalog,
  SeriesRule,
  Task,
  Through,
  ViewClock,
} from "@todo/contract";
import { replaceFile } from "@todo/private-files/replace";
import type { DesktopProfileDraftSummary } from "./bridge.ts";
import {
  createDraftStoreMethods,
  isSafeStateKey,
  mergeProfileState,
  type PersistedEditorDraft,
  parseEditorDrafts,
  parseLastProfileId,
} from "./desktop-state-drafts.ts";

export const DESKTOP_STATE_FILE = "state.json";
export const DESKTOP_STATE_VERSION = 1;
export const MAX_QUICK_ADD_DRAFT_BYTES = 64 * 1024;

export type PersistedMaterializedView = {
  readonly profile_id: Bootstrap["profile_id"];
  readonly cursor: Bootstrap["cursor"];
  readonly through: Bootstrap["through"];
  readonly view_clock: Bootstrap["view_clock"];
  readonly tasks: Bootstrap["tasks"];
  readonly dependencies: Bootstrap["dependencies"];
  readonly graph: Bootstrap["graph"];
  readonly catalog: Bootstrap["catalog"];
  readonly series: NonNullable<Bootstrap["series"]>;
};

export type PersistedCursorState = {
  readonly cursor: Cursor;
  readonly generation: Through["generation"];
  readonly through: Through;
  readonly viewClock: ViewClock;
  readonly materializedView?: PersistedMaterializedView;
};

export type PersistedProfileState = {
  readonly cursorState?: PersistedCursorState;
  readonly quickAddDraft?: string;
  readonly editorDrafts?: Readonly<Record<string, PersistedEditorDraft>>;
};

export type DesktopStateData = {
  readonly version: typeof DESKTOP_STATE_VERSION;
  readonly lastProfileId?: string;
  readonly profiles: Readonly<Record<string, PersistedProfileState>>;
};

export interface DesktopStateStore {
  getProfileState(profileId: string): PersistedProfileState | undefined;
  setProfileCursorState(
    profileId: string,
    state: PersistedCursorState | null,
  ): void;
  getInitialSnapshot(profileId: string): ProfileSnapshot | undefined;
  getQuickAddDraft(profileId: string): string;
  setQuickAddDraft(profileId: string, draft: string): void;
  getLastProfileId(): string | undefined;
  setLastProfileId(profileId: string | null): void;
  getEditorDrafts(
    profileId: string,
  ): Readonly<Record<string, PersistedEditorDraft>>;
  setEditorDraft(profileId: string, draft: PersistedEditorDraft): void;
  clearEditorDraft(profileId: string, taskId: string): void;
  getDraftSummaries(
    excludeProfileId?: string,
  ): readonly DesktopProfileDraftSummary[];
  clearProfile(profileId: string): void;
  /** Removes the saved Tasks of every Profile and keeps the drafts. */
  clearSnapshots(): void;
  clearAll(): void;
  readState(): DesktopStateData;
}

function emptyDesktopState(): DesktopStateData {
  return { version: DESKTOP_STATE_VERSION, profiles: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isValidProfileId(profileId: string): boolean {
  return isSafeStateKey(profileId);
}

function parseThrough(raw: unknown): Through | undefined {
  if (!isRecord(raw)) return undefined;
  if (typeof raw.generation !== "string" || !isNonNegativeInt(raw.seq)) {
    return undefined;
  }
  return {
    generation: raw.generation,
    seq: raw.seq,
  };
}

function parseViewClock(raw: unknown): ViewClock | undefined {
  if (!isRecord(raw)) return undefined;
  if (
    !isNonEmptyString(raw.now) ||
    !isNonEmptyString(raw.day) ||
    !isNonEmptyString(raw.time_zone)
  ) {
    return undefined;
  }
  return {
    now: raw.now as ViewClock["now"],
    day: raw.day as ViewClock["day"],
    time_zone: raw.time_zone as ViewClock["time_zone"],
  };
}

function isValidTaskRow(raw: unknown, profileId: string): raw is Task {
  if (!isRecord(raw)) return false;
  return (
    isNonEmptyString(raw.id) &&
    raw.profile_id === profileId &&
    raw.deleted_at === null &&
    typeof raw.title === "string" &&
    typeof raw.status === "string" &&
    typeof raw.version === "number" &&
    Number.isInteger(raw.version)
  );
}

function isValidDependencyRow(
  raw: unknown,
  profileId: string,
): raw is DependencyEdge {
  if (!isRecord(raw)) return false;
  return (
    isNonEmptyString(raw.dependent_id) &&
    isNonEmptyString(raw.blocker_id) &&
    raw.profile_id === profileId
  );
}

function isValidGraphRow(raw: unknown): raw is GraphRow {
  if (!isRecord(raw)) return false;
  if (
    !isNonEmptyString(raw.task_id) ||
    typeof raw.ready !== "boolean" ||
    typeof raw.blocked !== "boolean" ||
    !isNonNegativeInt(raw.open_blocker_count) ||
    !isRecord(raw.remaining_energy)
  ) {
    return false;
  }
  return (
    isNonNegativeInt(raw.remaining_energy.energy) &&
    isNonNegativeInt(raw.remaining_energy.unweighted)
  );
}

function isValidSeriesRow(raw: unknown): raw is SeriesRule {
  if (!isRecord(raw)) return false;
  return isNonEmptyString(raw.id) && isRecord(raw.recurrence);
}

function isValidCatalog(
  raw: unknown,
  profileId: string,
): raw is ProfileCatalog {
  if (!isRecord(raw)) return false;
  if (
    !isRecord(raw.profile) ||
    raw.profile.id !== profileId ||
    typeof raw.profile.name !== "string"
  ) {
    return false;
  }
  if (!Array.isArray(raw.projects) || !Array.isArray(raw.tags)) return false;
  if (!isRecord(raw.counts)) return false;
  const counts = raw.counts;
  if (
    !isNonNegativeInt(counts.all) ||
    !isNonNegativeInt(counts.today) ||
    !isNonNegativeInt(counts.overdue) ||
    !isNonNegativeInt(counts.scheduled) ||
    !isNonNegativeInt(counts.inbox)
  ) {
    return false;
  }
  if (!isRecord(raw.views)) return false;
  const views = raw.views;
  if (
    !Array.isArray(views.all) ||
    !Array.isArray(views.today) ||
    !Array.isArray(views.overdue) ||
    !Array.isArray(views.scheduled) ||
    !Array.isArray(views.inbox)
  ) {
    return false;
  }
  if (
    !Array.isArray(raw.dependency_order) ||
    !Array.isArray(raw.lightest_first)
  ) {
    return false;
  }
  return (
    raw.dependency_order.every(isNonEmptyString) &&
    raw.lightest_first.every(isNonEmptyString)
  );
}

function parseMaterializedView(
  raw: unknown,
): PersistedMaterializedView | undefined {
  if (!isRecord(raw)) return undefined;
  const profileId = raw.profile_id;
  const cursor = raw.cursor;
  if (!isNonEmptyString(profileId) || !isNonEmptyString(cursor)) {
    return undefined;
  }
  const through = parseThrough(raw.through);
  const viewClock = parseViewClock(raw.view_clock);
  if (!through || !viewClock) return undefined;
  if (
    !Array.isArray(raw.tasks) ||
    !Array.isArray(raw.dependencies) ||
    !Array.isArray(raw.graph)
  ) {
    return undefined;
  }
  const series = raw.series === undefined ? [] : raw.series;
  if (!Array.isArray(series)) return undefined;
  if (!raw.tasks.every((row) => isValidTaskRow(row, profileId))) {
    return undefined;
  }
  if (!raw.dependencies.every((row) => isValidDependencyRow(row, profileId))) {
    return undefined;
  }
  if (!raw.graph.every(isValidGraphRow)) return undefined;
  if (!series.every(isValidSeriesRow)) return undefined;
  if (!isValidCatalog(raw.catalog, profileId)) return undefined;

  return {
    profile_id: profileId as Bootstrap["profile_id"],
    cursor: cursor as Cursor,
    through,
    view_clock: viewClock,
    tasks: raw.tasks as Bootstrap["tasks"],
    dependencies: raw.dependencies as Bootstrap["dependencies"],
    graph: raw.graph as Bootstrap["graph"],
    catalog: raw.catalog as Bootstrap["catalog"],
    series: series as NonNullable<Bootstrap["series"]>,
  };
}

function parseCursorState(raw: unknown): PersistedCursorState | undefined {
  if (!isRecord(raw)) return undefined;
  if (!isNonEmptyString(raw.cursor) || typeof raw.generation !== "string") {
    return undefined;
  }
  const through = parseThrough(raw.through);
  const viewClock = parseViewClock(raw.viewClock);
  if (!through || !viewClock || through.generation !== raw.generation) {
    return undefined;
  }
  const materializedView =
    raw.materializedView === undefined
      ? undefined
      : parseMaterializedView(raw.materializedView);

  return {
    cursor: raw.cursor as Cursor,
    generation: raw.generation,
    through,
    viewClock,
    ...(materializedView === undefined ? {} : { materializedView }),
  };
}

function parseProfileState(raw: unknown): PersistedProfileState | undefined {
  if (!isRecord(raw)) return undefined;
  const cursorState =
    raw.cursorState === undefined
      ? undefined
      : parseCursorState(raw.cursorState);
  const quickAddDraft =
    typeof raw.quickAddDraft === "string" &&
    raw.quickAddDraft.length > 0 &&
    Buffer.byteLength(raw.quickAddDraft, "utf8") <= MAX_QUICK_ADD_DRAFT_BYTES
      ? raw.quickAddDraft
      : undefined;
  const editorDrafts =
    raw.editorDrafts === undefined
      ? undefined
      : parseEditorDrafts(raw.editorDrafts);

  return mergeProfileState(undefined, {
    cursorState,
    quickAddDraft,
    editorDrafts,
  });
}

/** Parses persisted `state.json` payloads, returning clean empty state on corruption. */
export function parseDesktopState(raw: unknown): DesktopStateData {
  if (!isRecord(raw) || raw.version !== DESKTOP_STATE_VERSION) {
    return emptyDesktopState();
  }
  if (!isRecord(raw.profiles)) return emptyDesktopState();

  const lastProfileId = parseLastProfileId(raw.lastProfileId);
  const entries: Array<[string, PersistedProfileState]> = [];
  for (const [profileId, value] of Object.entries(raw.profiles)) {
    if (!isValidProfileId(profileId)) continue;
    const parsed = parseProfileState(value);
    if (parsed !== undefined) entries.push([profileId, parsed]);
  }
  return {
    version: DESKTOP_STATE_VERSION,
    ...(lastProfileId === undefined ? {} : { lastProfileId }),
    profiles: Object.fromEntries(entries),
  };
}

/** Converts an in-memory `ProfileSnapshot` into JSON-serializable materialized view fields. */
export function serializeProfileSnapshot(
  snapshot: ProfileSnapshot,
): PersistedMaterializedView {
  return {
    profile_id: snapshot.profile_id,
    cursor: snapshot.cursor,
    through: snapshot.through,
    view_clock: snapshot.view_clock,
    tasks: [...snapshot.tasks.values()],
    dependencies: [...snapshot.dependencies.values()],
    graph: [...snapshot.graph.values()],
    catalog: snapshot.catalog,
    series: [...snapshot.series.values()],
  };
}

/** Builds a persisted cursor state entry (including materialized view) from a live snapshot. */
export function cursorStateFromSnapshot(
  snapshot: ProfileSnapshot,
): PersistedCursorState {
  return {
    cursor: snapshot.cursor,
    generation: snapshot.through.generation,
    through: snapshot.through,
    viewClock: snapshot.view_clock,
    materializedView: serializeProfileSnapshot(snapshot),
  };
}

/**
 * Reconstructs a `ProfileSnapshot` only when the persisted materialized view matches
 * the saved Profile, cursor, generation, sequence, and view clock; returns `undefined`
 * otherwise so `profile-sync.ts` falls back cleanly to a fresh Bootstrap.
 */
export function resolveInitialSnapshot(
  profileId: string,
  cursorState: PersistedCursorState | undefined,
): ProfileSnapshot | undefined {
  if (!isValidProfileId(profileId) || !cursorState?.materializedView) {
    return undefined;
  }
  const view = parseMaterializedView(cursorState.materializedView);
  if (!view) return undefined;
  if (
    view.profile_id !== profileId ||
    view.cursor !== cursorState.cursor ||
    view.through.generation !== cursorState.generation ||
    view.through.generation !== cursorState.through.generation ||
    view.through.seq !== cursorState.through.seq ||
    view.view_clock.now !== cursorState.viewClock.now ||
    view.view_clock.day !== cursorState.viewClock.day ||
    view.view_clock.time_zone !== cursorState.viewClock.time_zone ||
    view.catalog.profile.id !== profileId
  ) {
    return undefined;
  }
  const bootstrap: Bootstrap = {
    kind: "bootstrap",
    profile_id: view.profile_id,
    cursor: view.cursor,
    through: view.through,
    view_clock: view.view_clock,
    tasks: view.tasks,
    dependencies: view.dependencies,
    graph: view.graph,
    catalog: view.catalog,
    series: view.series,
  };
  return profileSnapshotFromBootstrap(bootstrap);
}

function withoutProfile(
  profiles: Readonly<Record<string, PersistedProfileState>>,
  profileId: string,
): Record<string, PersistedProfileState> {
  return Object.fromEntries(
    Object.entries(profiles).filter(([key]) => key !== profileId),
  );
}

function writeAtomicStateFile(filePath: string, state: DesktopStateData): void {
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  const temporary = `${filePath}.${randomUUID()}`;
  const fd = openSync(temporary, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, `${JSON.stringify(state)}\n`, "utf8");
    } finally {
      closeSync(fd);
    }
    replaceFile(temporary, filePath);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function readStateFile(filePath: string): DesktopStateData {
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return emptyDesktopState();
    }
    throw error;
  }
  try {
    return parseDesktopState(JSON.parse(raw) as unknown);
  } catch {
    return emptyDesktopState();
  }
}

function createStoreWithPersistence(
  initialState: DesktopStateData,
  persist: (next: DesktopStateData) => void,
): DesktopStateStore {
  let state = initialState;

  function readOwnProfile(
    profileId: string,
  ): PersistedProfileState | undefined {
    if (!isValidProfileId(profileId)) return undefined;
    return Object.hasOwn(state.profiles, profileId)
      ? state.profiles[profileId]
      : undefined;
  }

  function updateState(
    nextProfiles: Readonly<Record<string, PersistedProfileState>>,
    nextLastProfileId: string | undefined,
  ): void {
    const next: DesktopStateData = {
      version: DESKTOP_STATE_VERSION,
      ...(nextLastProfileId === undefined
        ? {}
        : { lastProfileId: nextLastProfileId }),
      profiles: nextProfiles,
    };
    state = next;
    persist(next);
  }

  function requireValidProfileId(profileId: string): void {
    if (!isValidProfileId(profileId)) {
      throw new Error("Todo desktop state received an invalid Profile id.");
    }
  }

  function writeProfileEntry(
    profileId: string,
    merged: PersistedProfileState | undefined,
    nextLastProfileId: string | undefined = state.lastProfileId,
  ): void {
    const nextProfiles =
      merged === undefined
        ? withoutProfile(state.profiles, profileId)
        : { ...state.profiles, [profileId]: merged };
    updateState(nextProfiles, nextLastProfileId);
  }

  return {
    getProfileState: readOwnProfile,
    setProfileCursorState(profileId, cursorState) {
      requireValidProfileId(profileId);
      const existing = readOwnProfile(profileId);
      if (cursorState === null) {
        if (!existing?.cursorState) return;
        writeProfileEntry(
          profileId,
          mergeProfileState(existing, { cursorState: undefined }),
        );
        return;
      }
      const normalized = parseCursorState(cursorState);
      if (!normalized) {
        throw new Error("Todo desktop state received an invalid cursor state.");
      }
      writeProfileEntry(
        profileId,
        mergeProfileState(existing, { cursorState: normalized }),
      );
    },
    getInitialSnapshot(profileId) {
      return resolveInitialSnapshot(
        profileId,
        readOwnProfile(profileId)?.cursorState,
      );
    },
    ...createDraftStoreMethods<PersistedCursorState>({
      maxQuickAddDraftBytes: MAX_QUICK_ADD_DRAFT_BYTES,
      getState: () => state,
      requireValidProfileId,
      readOwnProfile,
      withoutProfile,
      updateState,
      writeProfileEntry,
    }),
    readState: () => state,
  };
}

/** Creates a scratch-isolated, memory-only desktop state store with zero disk I/O. */
export function createMemoryDesktopStateStore(): DesktopStateStore {
  return createStoreWithPersistence(emptyDesktopState(), () => {});
}

/** Creates an atomic `0o600` file-backed desktop state store at `filePath`. */
export function createFileDesktopStateStore(
  filePath: string,
): DesktopStateStore {
  return createStoreWithPersistence(readStateFile(filePath), (next) => {
    writeAtomicStateFile(filePath, next);
  });
}

/** Creates the appropriate desktop state store for stock (`state.json`) or `--scratch` mode. */
export function createDesktopStateStore({
  userData,
  scratch,
  fileName = DESKTOP_STATE_FILE,
}: {
  readonly userData: string;
  readonly scratch: boolean;
  readonly fileName?: string;
}): DesktopStateStore {
  return scratch
    ? createMemoryDesktopStateStore()
    : createFileDesktopStateStore(join(userData, fileName));
}
