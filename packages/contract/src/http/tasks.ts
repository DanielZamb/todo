import {
  AttachManyRequest,
  AttachmentId,
  AttachTask,
  BatchEditRequest,
  CreateSeries,
  DetachTask,
  EditSeries,
  ImportRequest,
  LabelAttachment,
  MoveTask,
  ProfileId,
  PurgeTask,
  QuickAddDraft,
  QuickAddInput,
  RevertTask,
  SetRecurrence,
  SkipOccurrence,
  TaskId,
  UploadAttachment,
} from "@todo/domain";
import { ActedOpLogEntry, OpLogEntry } from "@todo/domain/history";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api";
import { AttachManyReport, AttachmentImage } from "../task/attachments.ts";
import { BatchEditReport, ImportReport } from "../task/bulk-replies.ts";
import { taskDependencyErrors } from "../task/dependencies.ts";
import {
  AddedDependency,
  AdditionRefusal,
  BatchEdgeReport,
  BatchEdgeRequest,
  DependRequest,
  RemovalRefusal,
  RemovedDependency,
} from "../task/dependency-intents.ts";
import { TaskFilters } from "../task/filters.ts";
import { GraphReport } from "../task/graph.ts";
import {
  CreateTask,
  DeletePreviewConfirmationDescription,
  DeleteTask,
  EditTask,
  TransitionTask,
} from "../task/intents.ts";
import {
  PurgeReport,
  PurgeRequiresDelete,
  PurgeStoppedBySnapshot,
} from "../task/purge.ts";
import { TaskRead, TaskWrite } from "../task/replies.ts";
import {
  readCatalog,
  readPlanningView,
  readProjects,
  readTags,
} from "./catalog.ts";
import {
  CreateConflict,
  FilterUsageError,
  Forbidden,
  InternalError,
  InvalidTask,
  InvalidTaskInput,
  NotFound,
  ProfileNotFound,
  QueryRejected,
  SearchTooBroadResponse,
  TaskConflict,
} from "./errors.ts";
import {
  Authorization,
  RequestDecoding,
  ValidationHistory,
} from "./middleware.ts";
import { deleteProfile, listProfiles, lookupTasks } from "./profiles.ts";

const profile = { profile: ProfileId };
const target = { ...profile, task: TaskId };
const HistoryWithActorsDescription =
  "The same History as the Task's history route, in the same order, with each entry also saying who acted: actor_kind (session, token, owner, scheduler, anonymous, or unknown for a row written before the kind was recorded) and, for a Token, actor_label, the Token's name when the row was written. A Token renamed or deleted later keeps the name it had.";
const scopedErrors = [QueryRejected, Forbidden, ProfileNotFound, InternalError];
const writeErrors = [...scopedErrors, InvalidTaskInput];
const attachmentReadErrors = [
  Forbidden,
  ProfileNotFound,
  NotFound,
  InternalError,
];
const attachmentWriteErrors = [...attachmentReadErrors, TaskConflict];
const createDependencyError = Schema.Union([
  taskDependencyErrors.cycle,
  taskDependencyErrors.profileMismatch,
]).annotate({ httpApiStatus: 422 });
const transitionDependencyError = Schema.Union([
  taskDependencyErrors.blocked,
  taskDependencyErrors.blocksDoneTask,
]).annotate({ httpApiStatus: 422 });
const deleteDependencyError = taskDependencyErrors.hasDependencies.annotate({
  httpApiStatus: 422,
});
const revertDependencyError = Schema.Union([
  taskDependencyErrors.cycle,
  taskDependencyErrors.profileMismatch,
  taskDependencyErrors.tooMany,
  taskDependencyErrors.blocked,
  taskDependencyErrors.blocksDoneTask,
]).annotate({ httpApiStatus: 422 });
export const Tasks = HttpApiGroup.make("tasks")
  .add(
    HttpApiEndpoint.get("list", "/profiles/:profile/tasks", {
      params: profile,
      query: TaskFilters,
      success: Schema.Array(TaskRead),
      error: [...scopedErrors, FilterUsageError, SearchTooBroadResponse],
    }).middleware(RequestDecoding),
    HttpApiEndpoint.get("show", "/profiles/:profile/tasks/:task", {
      params: target,
      success: TaskRead,
      error: [...scopedErrors, NotFound],
    }).middleware(RequestDecoding),
    HttpApiEndpoint.post("create", "/profiles/:profile/tasks", {
      params: profile,
      payload: CreateTask,
      success: TaskWrite,
      error: [...writeErrors, CreateConflict, createDependencyError],
    }).middleware(ValidationHistory),
    HttpApiEndpoint.post("createSeries", "/profiles/:profile/series", {
      params: profile,
      payload: CreateSeries,
      success: TaskWrite,
      error: [...writeErrors, CreateConflict, createDependencyError],
    }).middleware(ValidationHistory),
    HttpApiEndpoint.patch("edit", "/profiles/:profile/tasks/:task", {
      params: target,
      payload: EditTask,
      success: TaskWrite,
      error: [...writeErrors, NotFound, TaskConflict],
    }).middleware(ValidationHistory),
    HttpApiEndpoint.patch(
      "editSeries",
      "/profiles/:profile/tasks/:task/series",
      {
        params: target,
        payload: EditSeries,
        success: TaskWrite,
        error: [...writeErrors, NotFound, TaskConflict],
      },
    ).middleware(ValidationHistory),
    HttpApiEndpoint.patch(
      "setRecurrence",
      "/profiles/:profile/tasks/:task/recurrence",
      {
        params: target,
        payload: SetRecurrence,
        success: TaskWrite,
        error: [...writeErrors, NotFound, TaskConflict],
      },
    ).middleware(ValidationHistory),
    HttpApiEndpoint.post(
      "skipOccurrence",
      "/profiles/:profile/tasks/:task/skip",
      {
        params: target,
        payload: SkipOccurrence,
        success: TaskWrite,
        error: [...writeErrors, NotFound, TaskConflict],
      },
    ).middleware(ValidationHistory),
    HttpApiEndpoint.post(
      "transition",
      "/profiles/:profile/tasks/:task/transition",
      {
        params: target,
        payload: TransitionTask,
        success: TaskWrite,
        error: [
          ...writeErrors,
          NotFound,
          TaskConflict,
          transitionDependencyError,
        ],
      },
    ).middleware(ValidationHistory),
    HttpApiEndpoint.delete("delete", "/profiles/:profile/tasks/:task", {
      params: target,
      query: DeleteTask,
      success: TaskWrite,
      error: [
        ...scopedErrors,
        NotFound,
        TaskConflict,
        deleteDependencyError,
        InvalidTaskInput,
      ],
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
    HttpApiEndpoint.post("move", "/profiles/:profile/tasks/:task/move", {
      params: target,
      payload: MoveTask,
      success: TaskWrite,
      error: [
        Forbidden,
        ProfileNotFound,
        NotFound,
        TaskConflict,
        InvalidTask,
        InternalError,
      ],
    }).middleware(ValidationHistory),
    HttpApiEndpoint.post("copy", "/profiles/:profile/tasks/:task/copy", {
      params: target,
      payload: MoveTask,
      success: TaskWrite,
      error: [
        Forbidden,
        ProfileNotFound,
        NotFound,
        TaskConflict,
        InvalidTaskInput,
        InternalError,
      ],
    }).middleware(ValidationHistory),
    HttpApiEndpoint.post("purge", "/profiles/:profile/tasks/:task/purge", {
      params: target,
      payload: PurgeTask,
      success: PurgeReport,
      error: [
        Forbidden,
        ProfileNotFound,
        NotFound,
        TaskConflict,
        PurgeRequiresDelete,
        PurgeStoppedBySnapshot,
        InvalidTaskInput,
        InternalError,
      ],
    }).middleware(RequestDecoding),
    HttpApiEndpoint.post("revert", "/profiles/:profile/tasks/:task/revert", {
      params: target,
      payload: RevertTask,
      success: TaskWrite,
      error: [
        Forbidden,
        ProfileNotFound,
        NotFound,
        TaskConflict,
        InvalidTaskInput,
        revertDependencyError,
        InternalError,
      ],
    }).middleware(ValidationHistory),
    HttpApiEndpoint.post(
      "depend",
      "/profiles/:profile/tasks/:task/dependencies",
      {
        params: target,
        payload: DependRequest,
        success: AddedDependency,
        error: [...writeErrors, TaskConflict, AdditionRefusal],
      },
    ).middleware(ValidationHistory),
    HttpApiEndpoint.post(
      "undepend",
      "/profiles/:profile/tasks/:task/dependencies/remove",
      {
        params: target,
        payload: DependRequest,
        success: RemovedDependency,
        error: [...writeErrors, TaskConflict, RemovalRefusal],
      },
    ).middleware(ValidationHistory),
    HttpApiEndpoint.post(
      "batchDepend",
      "/profiles/:profile/dependencies/batch",
      {
        params: profile,
        payload: BatchEdgeRequest,
        success: BatchEdgeReport,
        error: scopedErrors,
      },
    ).middleware(RequestDecoding),
    HttpApiEndpoint.get("graph", "/profiles/:profile/tasks/:task/graph", {
      params: target,
      success: GraphReport,
      error: [...scopedErrors, NotFound],
    }).middleware(RequestDecoding),
    HttpApiEndpoint.post(
      "attach",
      "/profiles/:profile/tasks/:task/attachments",
      {
        params: target,
        payload: AttachTask,
        success: TaskWrite,
        error: [...attachmentWriteErrors, InvalidTaskInput],
      },
    ).middleware(ValidationHistory),
    HttpApiEndpoint.post(
      "detach",
      "/profiles/:profile/tasks/:task/attachments/detach",
      {
        params: target,
        payload: DetachTask,
        success: TaskWrite,
        error: attachmentWriteErrors,
      },
    ).middleware(ValidationHistory),
    HttpApiEndpoint.post(
      "labelAttachment",
      "/profiles/:profile/tasks/:task/attachments/label",
      {
        params: target,
        payload: LabelAttachment,
        success: TaskWrite,
        error: attachmentWriteErrors,
      },
    ).middleware(ValidationHistory),
    HttpApiEndpoint.post(
      "uploadAttachment",
      "/profiles/:profile/tasks/:task/attachments/upload",
      {
        params: target,
        payload: UploadAttachment,
        success: TaskWrite,
        error: [...attachmentWriteErrors, InvalidTaskInput],
      },
    ).middleware(ValidationHistory),
    HttpApiEndpoint.get(
      "attachmentImage",
      "/profiles/:profile/tasks/:task/attachments/:attachment/image",
      {
        params: { ...target, attachment: AttachmentId },
        success: AttachmentImage,
        error: attachmentReadErrors,
      },
    ).middleware(RequestDecoding),
    HttpApiEndpoint.post("attachMany", "/profiles/:profile/attachments/batch", {
      params: profile,
      payload: AttachManyRequest,
      success: AttachManyReport,
      error: [Forbidden, ProfileNotFound, InternalError],
    }).middleware(RequestDecoding),
    HttpApiEndpoint.post("batchEdit", "/profiles/:profile/batch-edit", {
      params: profile,
      payload: BatchEditRequest,
      success: BatchEditReport,
      error: [Forbidden, ProfileNotFound, InternalError],
    }).middleware(RequestDecoding),
    HttpApiEndpoint.post("importTasks", "/profiles/:profile/import", {
      params: profile,
      payload: ImportRequest,
      success: ImportReport,
      error: [Forbidden, ProfileNotFound, InternalError],
    }).middleware(RequestDecoding),
  )
  .middleware(Authorization);

export const Reads = HttpApiGroup.make("reads")
  .add(
    HttpApiEndpoint.get("history", "/profiles/:profile/tasks/:task/history", {
      params: target,
      success: Schema.Array(OpLogEntry),
      error: scopedErrors,
    }).middleware(RequestDecoding),
    HttpApiEndpoint.get(
      "historyWithActors",
      "/profiles/:profile/tasks/:task/history/with-actors",
      {
        params: target,
        success: Schema.Array(ActedOpLogEntry),
        error: scopedErrors,
      },
    )
      .annotate(OpenApi.Description, HistoryWithActorsDescription)
      .middleware(RequestDecoding),
    listProfiles,
    lookupTasks,
    deleteProfile,
    readProjects,
    readTags,
    readCatalog,
    readPlanningView,
    HttpApiEndpoint.post("quickAdd", "/profiles/:profile/quick-add/parse", {
      params: profile,
      payload: QuickAddInput,
      success: QuickAddDraft,
      error: [...scopedErrors, InvalidTaskInput],
    }).middleware(RequestDecoding),
  )
  .middleware(Authorization);
