export class OperationCleanupFailure extends AggregateError {
  constructor(operation: unknown, cleanup: unknown);
  readonly operation: unknown;
  readonly cleanup: unknown;
}

export function combineFailures(errors: readonly unknown[]): unknown;
export function throwFailures(errors: readonly unknown[]): void;
export function rejectionReasons(
  results: readonly PromiseSettledResult<unknown>[],
): unknown[];
export function failAfterCleanup(
  operation: unknown,
  close: () => unknown,
): Promise<never>;
export function withCleanup<A>(
  use: () => A,
  ...closures: (() => unknown)[]
): Promise<Awaited<A>>;
export function errorGraph(error: unknown): IterableIterator<unknown>;
export function errorCauses(error: unknown): string[];
