export class OperationCleanupFailure extends AggregateError {
  constructor(operation, cleanup) {
    super(
      [operation, cleanup],
      `${String(operation)} (cleanup also failed: ${String(cleanup)})`,
      { cause: cleanup },
    );
    this.operation = operation;
    this.cleanup = cleanup;
  }
}

export function combineFailures(errors) {
  const distinct = [...new Set(errors)];
  return distinct.length > 1
    ? new AggregateError(distinct, "Multiple cleanup failures")
    : distinct[0];
}

export function throwFailures(errors) {
  if (errors.length > 0) throw combineFailures(errors);
}

export function rejectionReasons(results) {
  return results.flatMap((result) =>
    result.status === "rejected" ? [result.reason] : [],
  );
}

export async function failAfterCleanup(operation, close) {
  try {
    await close();
  } catch (cleanup) {
    if (operation !== cleanup) {
      if (operation instanceof OperationCleanupFailure)
        throw new OperationCleanupFailure(
          operation.operation,
          combineFailures([operation.cleanup, cleanup]),
        );
      throw new OperationCleanupFailure(operation, cleanup);
    }
  }
  throw operation;
}

async function closeAll(closures) {
  const failures = [];
  for (const close of closures) {
    try {
      await close();
    } catch (error) {
      failures.push(error);
    }
  }
  throwFailures(failures);
}

export async function withCleanup(use, ...closures) {
  let value;
  try {
    value = await use();
  } catch (operation) {
    return failAfterCleanup(operation, () => closeAll(closures));
  }
  await closeAll(closures);
  return value;
}

export function* errorGraph(error, seen = new Set()) {
  if (seen.has(error)) return;
  seen.add(error);
  yield error;
  if (!(error instanceof Error)) return;
  if (error.cause !== undefined) yield* errorGraph(error.cause, seen);
  if (error instanceof AggregateError)
    for (const cause of error.errors) yield* errorGraph(cause, seen);
}

export function errorCauses(error) {
  const [, ...causes] = errorGraph(error);
  return causes.map((cause) =>
    cause instanceof Error ? cause.message : String(cause),
  );
}
