import { ProfileId, TaskId } from "@todo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api";
import { OpLogEntry } from "../history/entries.ts";
import { TaskFilters } from "../task/filters.ts";
import {
  CreateTask,
  DeletePreviewConfirmationDescription,
  DeleteTask,
  EditTask,
  TransitionTask,
} from "../task/intents.ts";
import { TaskRead, TaskWrite } from "../task/replies.ts";
import {
  Conflict,
  DependencyRejected,
  FilterUsageError,
  Forbidden,
  InternalError,
  InvalidTask,
  NotFound,
  ProfileNotFound,
  SearchTooBroadResponse,
} from "./errors.ts";
import { Authorization, ValidationHistory } from "./middleware.ts";

const profile = { profile: ProfileId };
const target = { ...profile, task: TaskId };
const scopedErrors = [Forbidden, ProfileNotFound, InternalError];
const writeErrors = [...scopedErrors, InvalidTask, DependencyRejected];
export const Tasks = HttpApiGroup.make("tasks")
  .add(
    HttpApiEndpoint.get("list", "/profiles/:profile/tasks", {
      params: profile,
      query: TaskFilters,
      success: Schema.Array(TaskRead),
      error: [...scopedErrors, FilterUsageError, SearchTooBroadResponse],
    }),
    HttpApiEndpoint.get("show", "/profiles/:profile/tasks/:task", {
      params: target,
      success: TaskRead,
      error: [...scopedErrors, NotFound],
    }),
    HttpApiEndpoint.post("create", "/profiles/:profile/tasks", {
      params: profile,
      payload: CreateTask,
      success: TaskWrite,
      error: [...writeErrors, Conflict],
    }).middleware(ValidationHistory),
    HttpApiEndpoint.patch("edit", "/profiles/:profile/tasks/:task", {
      params: target,
      payload: EditTask,
      success: TaskWrite,
      error: [...writeErrors, NotFound, Conflict],
    }).middleware(ValidationHistory),
    HttpApiEndpoint.post(
      "transition",
      "/profiles/:profile/tasks/:task/transition",
      {
        params: target,
        payload: TransitionTask,
        success: TaskWrite,
        error: [...writeErrors, NotFound, Conflict],
      },
    ).middleware(ValidationHistory),
    HttpApiEndpoint.delete("delete", "/profiles/:profile/tasks/:task", {
      params: target,
      query: DeleteTask,
      success: TaskWrite,
      error: [...writeErrors, NotFound, Conflict],
    })
      .middleware(ValidationHistory)
      .annotate(OpenApi.Description, DeletePreviewConfirmationDescription)
      .annotate(
        OpenApi.Transform,
        (operation: Partial<OpenApi.OpenAPISpecOperation>) => ({
          ...operation,
          parameters: operation.parameters?.map((parameter) =>
            parameter.name === "from_version"
              ? {
                  ...parameter,
                  description: DeletePreviewConfirmationDescription,
                }
              : parameter,
          ),
        }),
      ),
  )
  .middleware(Authorization);

export const Reads = HttpApiGroup.make("reads")
  .add(
    HttpApiEndpoint.get("history", "/profiles/:profile/tasks/:task/history", {
      params: target,
      success: Schema.Array(OpLogEntry),
      error: scopedErrors,
    }),
  )
  .middleware(Authorization);
