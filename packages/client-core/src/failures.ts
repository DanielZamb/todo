type RuntimeCode =
  | "server_required"
  | "write_outcome_unknown"
  | "request_too_large"
  | "incompatible_contract"
  | "invalid_response"
  | "stale_scope"
  | "cancelled"
  | "runtime";

type FailureDetails =
  | { readonly code: RuntimeCode; readonly exitCode: 1 }
  | { readonly code: "invalid_args"; readonly exitCode: 2 }
  | { readonly code: "auth_required"; readonly exitCode: 3 };

export class ClientFailure extends Error {
  constructor(
    readonly details: FailureDetails,
    message: string,
  ) {
    super(message);
    this.name = "ClientFailure";
  }

  get code() {
    return this.details.code;
  }

  get exitCode() {
    return this.details.exitCode;
  }
}

export class HttpRefusal<Body = unknown> extends Error {
  constructor(
    readonly status: number,
    readonly body: Body,
  ) {
    super(`Todo refused the request (HTTP ${status}).`);
    this.name = "HttpRefusal";
  }
}

/** A host may raise this only when it knows the request never went out. */
export class RequestNotSent extends Error {}

export const serverRequired = (message = "Could not reach the Todo server.") =>
  new ClientFailure({ code: "server_required", exitCode: 1 }, message);

export const authRequired = () =>
  new ClientFailure(
    { code: "auth_required", exitCode: 3 },
    "invalid or expired session",
  );

export const invalidArgs = (message: string) =>
  new ClientFailure({ code: "invalid_args", exitCode: 2 }, message);

export const runtimeFailure = (code: RuntimeCode, message: string) =>
  new ClientFailure({ code, exitCode: 1 }, message);

export const unknownWriteOutcome = () =>
  runtimeFailure(
    "write_outcome_unknown",
    "The server may have applied this command. Inspect History before retrying.",
  );

export const invalidResponse = (message: string) =>
  runtimeFailure("invalid_response", message);
