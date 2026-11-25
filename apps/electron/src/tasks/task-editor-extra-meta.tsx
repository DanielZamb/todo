import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { memo } from "react";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { Task, TaskDraft } from "./commands.ts";
import type { EditField } from "./task-details-values.tsx";
import { ExternalIdField, SourceField } from "./task-editor-metadata.tsx";
import "./task-pickers.css";

type TaskExtraMetadataProps = {
  readonly task: Task;
  readonly values: TaskDraft;
  readonly locked: boolean;
  readonly profiler?: ShellProfiler;
  readonly onEdit: EditField;
};

function sameExtraMetadataProps(
  prev: TaskExtraMetadataProps,
  next: TaskExtraMetadataProps,
): boolean {
  return (
    prev.task === next.task &&
    prev.values === next.values &&
    prev.locked === next.locked &&
    prev.profiler === next.profiler
  );
}

/** Renders Source and empty-state External ID behind a closed disclosure below tabs. */
export const TaskExtraMetadata = memo(function TaskExtraMetadata({
  task,
  values,
  locked,
  profiler,
  onEdit,
}: TaskExtraMetadataProps) {
  const hasExternalId = Boolean(task.external_id || values.external_id);
  const externalValue =
    values.external_id !== undefined ? values.external_id : task.external_id;
  return (
    <Collapsible className="task-extra-collapsible" defaultOpen={false}>
      <CollapsibleTrigger className="task-extra-trigger">
        <Icon name="chevronDown" />
        Additional details
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <section
          className="task-details task-editor-extra-meta"
          aria-label="Additional metadata"
        >
          <dl>
            <div data-field="source">
              <dt>Source</dt>
              <dd>
                <SourceField
                  value={values.source ?? task.source}
                  locked={locked}
                  onEdit={onEdit}
                />
              </dd>
            </div>
            {!hasExternalId && (
              <div data-field="external_id">
                <dt>External ID</dt>
                <dd>
                  <ExternalIdField
                    value={externalValue}
                    locked={locked}
                    profiler={profiler}
                    onEdit={onEdit}
                  />
                </dd>
              </div>
            )}
          </dl>
        </section>
      </CollapsiblePanel>
    </Collapsible>
  );
}, sameExtraMetadataProps);
