export class OperationCleanupFailure extends AggregateError {
  constructor(
    readonly operation: unknown,
    readonly cleanup: unknown,
  ) {
    super(
      [operation, cleanup],
      `${String(operation)} (cleanup also failed: ${String(cleanup)})`,
      { cause: cleanup },
    );
  }
}

export async function failAfterCleanup(
  operation: unknown,
  close: () => Promise<void>,
): Promise<never> {
  try {
    await close();
  } catch (cleanup) {
    if (operation !== cleanup)
      throw new OperationCleanupFailure(operation, cleanup);
  }
  throw operation;
}

export function errorCauses(error: unknown): string[] {
  const seen = new Set<unknown>([error]);
  const causes: string[] = [];
  function visit(item: unknown) {
    if (!(item instanceof Error)) return;
    for (const cause of [
      item.cause,
      ...(item instanceof AggregateError ? item.errors : []),
    ]) {
      if (cause === undefined || seen.has(cause)) continue;
      seen.add(cause);
      causes.push(cause instanceof Error ? cause.message : String(cause));
      visit(cause);
    }
  }
  visit(error);
  return causes;
}
