import { HttpApi, OpenApi } from "effect/http-api";
import { Credentials, SignIn } from "./http/auth.ts";
import { Diagnostics } from "./http/diagnostics.ts";
import { Changes, Patches } from "./http/feeds.ts";
import { CONTRACT_MAJOR } from "./http/major.ts";
import { withOpenApiContractMajor } from "./http/openapi-headers.ts";
import { Profiler } from "./http/profiler.ts";
import { Snapshots } from "./http/snapshots.ts";
import { System } from "./http/system.ts";
import { Reads, Tasks } from "./http/tasks.ts";

export class TodoApi extends HttpApi.make("todo-api")
  .add(
    System,
    SignIn,
    Credentials,
    Tasks,
    Reads,
    Changes,
    Patches,
    Snapshots,
    Diagnostics,
    Profiler,
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "Todo local API",
      version: `${CONTRACT_MAJOR}.0.0`,
    }),
  )
  .annotate(OpenApi.Transform, withOpenApiContractMajor) {}
