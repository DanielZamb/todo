import { Context } from "effect";
import { HttpApiMiddleware, HttpApiSecurity } from "effect/http-api";
import {
  BadRequest,
  Forbidden,
  InternalError,
  ProfileNotFound,
  Unauthorized,
} from "./errors.ts";

export class RequestDecoding extends HttpApiMiddleware.Service<RequestDecoding>()(
  "todo/api/RequestDecoding",
  { error: BadRequest },
) {}
export class BearerCredential extends Context.Service<
  BearerCredential,
  string
>()("todo/api/BearerCredential") {}
export class Authorization extends HttpApiMiddleware.Service<
  Authorization,
  { provides: BearerCredential }
>()("todo/api/Authorization", {
  security: { bearer: HttpApiSecurity.bearer },
  error: Unauthorized,
}) {}

export class ValidationHistory extends HttpApiMiddleware.Service<
  ValidationHistory,
  { requires: BearerCredential }
>()("todo/api/ValidationHistory", {
  error: [Unauthorized, Forbidden, ProfileNotFound, InternalError, BadRequest],
}) {}
