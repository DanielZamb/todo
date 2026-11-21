import { Effect } from "effect";
import { HttpEffect, HttpServerResponse } from "effect/http";

export const CONTRACT_MAJOR = 1;
export const CONTRACT_MAJOR_HEADER = "X-Todo-Contract-Major";

export class ContractMajorMismatch extends Error {
  readonly _tag = "ContractMajorMismatch";

  constructor(readonly received: number) {
    super(
      `Todo contract major mismatch: client expects ${CONTRACT_MAJOR}, server reports ${received}`,
    );
  }
}

export const checkContractMajor = (received: number) =>
  received === CONTRACT_MAJOR
    ? Effect.void
    : Effect.fail(new ContractMajorMismatch(received));

export const withContractMajor = HttpEffect.withPreResponseHandler(
  (_request, response) =>
    Effect.succeed(
      HttpServerResponse.setHeader(
        response,
        CONTRACT_MAJOR_HEADER,
        String(CONTRACT_MAJOR),
      ),
    ),
);
