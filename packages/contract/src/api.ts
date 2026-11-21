import { HttpApi, OpenApi } from "effect/http-api";
import { Credentials, SignIn } from "./http/auth.ts";
import { CONTRACT_MAJOR } from "./http/major.ts";
import { RequestDecoding } from "./http/middleware.ts";
import { withOpenApiContractMajor } from "./http/openapi-headers.ts";
import { System } from "./http/system.ts";
import { Reads, Tasks } from "./http/tasks.ts";

export class TodoApi extends HttpApi.make("todo-api")
  .add(System, SignIn, Credentials, Tasks, Reads)
  .middleware(RequestDecoding)
  .annotateMerge(
    OpenApi.annotations({
      title: "Todo local API",
      version: `${CONTRACT_MAJOR}.0.0`,
    }),
  )
  .annotate(OpenApi.Transform, withOpenApiContractMajor) {}
