import type {
  ProfileSnapshot,
  ProfileSync,
  SyncedProfileScope,
} from "@todo/client-core";
import { type DesktopConnection, readHistory } from "./connection.ts";
import type { ProfileId, SessionTask, View } from "./session-types.ts";

export type ReminderDelivery = {
  readonly seq: number;
  readonly generation: string;
  readonly profileId: ProfileId;
  readonly taskId: SessionTask["id"];
  readonly dueAt: string;
  readonly title: string;
};

export type ReminderCandidate = {
  readonly taskId: SessionTask["id"];
  readonly dueKeys: readonly string[];
};

export type ReminderScanWindow = {
  readonly profileId: ProfileId;
  readonly generation: string;
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly candidates: readonly ReminderCandidate[];
};

export function normalizeDueKey(utc: string): string {
  return utc.replace(
    /(?:\.([0-9]+))?Z$/,
    (_match, fraction: string | undefined) =>
      `.${(fraction ?? "").replace(/0+$/, "").padEnd(3, "0")}Z`,
  );
}

export function reminderDueCacheKey(
  generation: string,
  taskId: string,
  dueUtc: string,
): string {
  return `${generation}:${taskId}:${normalizeDueKey(dueUtc)}`;
}

function hasSameTaskVersions(
  prev: ProfileSnapshot,
  next: ProfileSnapshot,
): boolean {
  if (prev.tasks.size !== next.tasks.size) return false;
  for (const [id, task] of next.tasks) {
    const prior = prev.tasks.get(id);
    if (
      !prior ||
      prior.version !== task.version ||
      prior.status !== task.status
    ) {
      return false;
    }
  }
  return true;
}

function collectEligibleTasks(
  tasks: Iterable<SessionTask>,
  generation: string,
  alreadyReminded: ReadonlySet<string> | undefined,
  byTask: Map<SessionTask["id"], Set<string>>,
) {
  for (const task of tasks) {
    if (
      task.deleted_at !== null ||
      task.status !== "open" ||
      task.due_at === null ||
      task.due_at.kind !== "instant"
    ) {
      continue;
    }
    const dueKey = normalizeDueKey(task.due_at.utc);
    if (
      alreadyReminded?.has(reminderDueCacheKey(generation, task.id, dueKey))
    ) {
      continue;
    }
    let keys = byTask.get(task.id);
    if (!keys) {
      keys = new Set();
      byTask.set(task.id, keys);
    }
    keys.add(dueKey);
  }
}

export function detectReminderScanWindow(
  prev: ProfileSnapshot | undefined,
  next: ProfileSnapshot,
  alreadyReminded?: ReadonlySet<string>,
): ReminderScanWindow | undefined {
  if (
    !prev ||
    prev.profile_id !== next.profile_id ||
    prev.through.generation !== next.through.generation ||
    next.through.seq <= prev.through.seq
  ) {
    return undefined;
  }

  const isNoEntityChangePatch =
    prev.dependencies === next.dependencies &&
    prev.graph === next.graph &&
    prev.series === next.series &&
    (prev.tasks === next.tasks || hasSameTaskVersions(prev, next));
  const isMultiSeqAdvance = next.through.seq > prev.through.seq + 1;
  const isUnchangedTaskBootstrap =
    prev.tasks !== next.tasks &&
    prev.dependencies !== next.dependencies &&
    prev.graph !== next.graph &&
    prev.series !== next.series &&
    hasSameTaskVersions(prev, next);

  if (
    !isNoEntityChangePatch &&
    !isMultiSeqAdvance &&
    !isUnchangedTaskBootstrap
  ) {
    return undefined;
  }

  const generation = next.through.generation;
  const byTask = new Map<SessionTask["id"], Set<string>>();
  collectEligibleTasks(
    next.tasks.values(),
    generation,
    alreadyReminded,
    byTask,
  );
  if (isMultiSeqAdvance) {
    collectEligibleTasks(
      prev.tasks.values(),
      generation,
      alreadyReminded,
      byTask,
    );
  }
  if (byTask.size === 0) return undefined;

  const candidates: ReminderCandidate[] = [...byTask.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([taskId, keys]) => ({
      taskId,
      dueKeys: [...keys].sort(),
    }));

  return {
    profileId: next.profile_id,
    generation,
    fromSeq: prev.through.seq,
    toSeq: next.through.seq,
    candidates,
  };
}

export type TaskHistoryEntries = Awaited<ReturnType<typeof readHistory>>;

export function extractReminderDeliveries(
  entries: TaskHistoryEntries,
  window: Pick<
    ReminderScanWindow,
    "profileId" | "generation" | "fromSeq" | "toSeq"
  >,
): readonly ReminderDelivery[] {
  const bySeq = new Map<number, ReminderDelivery>();
  for (const entry of entries) {
    if (
      entry.outcome !== "committed" ||
      entry.profile !== window.profileId ||
      entry.seq <= window.fromSeq ||
      entry.seq > window.toSeq ||
      entry.event.kind !== "ReminderFired"
    ) {
      continue;
    }
    if (!bySeq.has(entry.seq)) {
      bySeq.set(entry.seq, {
        seq: entry.seq,
        generation: window.generation,
        profileId: window.profileId,
        taskId: entry.event.task_id,
        dueAt: entry.event.due_at,
        title: entry.event.title,
      });
    }
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

export function createReminderBridge(deps: {
  readonly getState: () => {
    readonly view: View;
    readonly active: ProfileSync | undefined;
    readonly connection: DesktopConnection | undefined;
    readonly credential: string | undefined;
    readonly accessVersion: number;
  };
  readonly readTaskHistory?: (
    scope: SyncedProfileScope,
    task: SessionTask["id"],
    options?: { readonly signal?: AbortSignal },
  ) => Promise<TaskHistoryEntries>;
}) {
  const readTaskHistory = deps.readTaskHistory ?? readHistory;

  return {
    async pollRemindersForRange(
      window: ReminderScanWindow,
      signal?: AbortSignal,
    ): Promise<readonly ReminderDelivery[]> {
      if (signal?.aborted) return [];
      const start = deps.getState();
      const scope = start.active?.getScope();
      if (
        start.view.kind !== "profile" ||
        start.view.signingOut ||
        start.view.reconnecting ||
        start.view.snapshot.profile_id !== window.profileId ||
        start.view.snapshot.through.generation !== window.generation ||
        !scope ||
        scope.profile !== window.profileId
      ) {
        return [];
      }

      const accessVersion = start.accessVersion;
      const isCurrent = () => {
        if (signal?.aborted) return false;
        const now = deps.getState();
        return (
          now.accessVersion === accessVersion &&
          now.active?.getScope() === scope &&
          now.view.kind === "profile" &&
          !now.view.signingOut &&
          !now.view.reconnecting &&
          now.view.snapshot.profile_id === window.profileId &&
          now.view.snapshot.through.generation === window.generation
        );
      };

      const collected = new Map<number, ReminderDelivery>();
      for (const candidate of window.candidates) {
        if (!isCurrent()) return [];
        try {
          const entries = await readTaskHistory(
            scope,
            candidate.taskId,
            signal ? { signal } : undefined,
          );
          if (!isCurrent()) return [];
          for (const delivery of extractReminderDeliveries(entries, window)) {
            if (!collected.has(delivery.seq)) {
              collected.set(delivery.seq, delivery);
            }
          }
        } catch {
          if (!isCurrent()) return [];
        }
      }

      if (!isCurrent()) return [];
      return [...collected.values()].sort((a, b) => a.seq - b.seq);
    },
  };
}

export function subscribeSnapshotReminders({
  subscribe,
  getView,
  pollRemindersForRange,
  onReminder,
}: {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getView: () => View;
  readonly pollRemindersForRange: (
    window: ReminderScanWindow,
    signal?: AbortSignal,
  ) => Promise<readonly ReminderDelivery[]>;
  readonly onReminder: (event: ReminderDelivery) => Promise<void> | void;
}) {
  const initialView = getView();
  let prevSnapshot: ProfileSnapshot | undefined =
    initialView.kind === "profile" &&
    !initialView.signingOut &&
    !initialView.reconnecting &&
    !initialView.connectionError
      ? initialView.snapshot
      : undefined;
  const remindedDues = new Set<string>();
  let scanAbort = new AbortController();
  let queue: Promise<void> = Promise.resolve();

  const resetScan = (
    nextSnapshot: ProfileSnapshot | undefined,
    clearReminded: boolean,
  ) => {
    scanAbort.abort();
    scanAbort = new AbortController();
    if (clearReminded) remindedDues.clear();
    prevSnapshot = nextSnapshot;
  };

  const unsubscribe = subscribe(() => {
    const current = getView();
    if (
      current.kind === "signedOut" ||
      current.kind === "unavailable" ||
      current.signingOut
    ) {
      resetScan(undefined, true);
      return;
    }
    if (current.kind === "choosing") {
      resetScan(undefined, false);
      return;
    }
    if (current.kind !== "profile") return;

    if (current.reconnecting || current.connectionError) {
      scanAbort.abort();
      scanAbort = new AbortController();
      return;
    }
    if (
      !prevSnapshot ||
      prevSnapshot.profile_id !== current.snapshot.profile_id
    ) {
      resetScan(current.snapshot, false);
      return;
    }
    if (
      prevSnapshot.through.generation !== current.snapshot.through.generation
    ) {
      resetScan(current.snapshot, true);
      return;
    }
    if (current.snapshot === prevSnapshot) return;

    const scan = detectReminderScanWindow(
      prevSnapshot,
      current.snapshot,
      remindedDues,
    );
    prevSnapshot = current.snapshot;
    if (!scan) return;

    const activeAbort = scanAbort;
    queue = queue.then(async () => {
      if (activeAbort.signal.aborted) return;
      const pendingCandidates = scan.candidates.filter((candidate) =>
        candidate.dueKeys.some(
          (dueKey) =>
            !remindedDues.has(
              reminderDueCacheKey(scan.generation, candidate.taskId, dueKey),
            ),
        ),
      );
      if (pendingCandidates.length === 0) return;

      const deliveries = await pollRemindersForRange(
        { ...scan, candidates: pendingCandidates },
        activeAbort.signal,
      ).catch(() => []);
      if (activeAbort.signal.aborted) return;

      for (const delivery of deliveries) {
        if (activeAbort.signal.aborted) return;
        remindedDues.add(
          reminderDueCacheKey(
            delivery.generation,
            delivery.taskId,
            delivery.dueAt,
          ),
        );
        await onReminder(delivery);
      }
    });
  });

  return () => {
    scanAbort.abort();
    unsubscribe();
  };
}
