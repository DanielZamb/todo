const metrics = [
  ["handler", "todo-handler"],
  ["authentication", "todo-auth"],
  ["writer_lock_wait", "todo-queue"],
  ["domain", "todo-domain"],
  ["database", "todo-db"],
  ["encoding", "todo-encode"],
] as const;

export type TimingAuthorization =
  | "owner_session"
  | "access_token"
  | "unauthenticated"
  | "refused";
export type ObservedServerTimings = Readonly<
  Partial<Record<(typeof metrics)[number][0], number>>
>;

function isObservedDuration(duration: number | undefined): duration is number {
  return duration !== undefined && Number.isFinite(duration) && duration >= 0;
}

export function serverTiming(
  authorization: TimingAuthorization,
  observed: ObservedServerTimings,
): string | undefined {
  if (
    authorization !== "owner_session" ||
    !isObservedDuration(observed.handler)
  ) {
    return undefined;
  }

  const values: string[] = [];
  for (const [phase, label] of metrics) {
    const duration = observed[phase];
    if (isObservedDuration(duration)) {
      values.push(`${label};dur=${Number(duration.toFixed(3))}`);
    }
  }
  return values.join(", ");
}
