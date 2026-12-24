import type { ImportCloseScope } from "@todo/contract";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Label } from "@ui-sdk/react/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import type { ReactNode } from "react";
import { Icon } from "../shell/icons.tsx";

export type ImportOptions = {
  readonly closeMissing: boolean;
  /** Empty when any Project counts. */
  readonly closeProjectId: string;
  readonly closePrefix: string;
  readonly addDependencies: boolean;
};

export const importCloseScope = ({
  closeProjectId,
  closePrefix,
}: ImportOptions): ImportCloseScope | undefined =>
  closeProjectId === "" && closePrefix.trim() === ""
    ? undefined
    : {
        ...(closeProjectId !== "" && {
          project_id: closeProjectId as NonNullable<
            ImportCloseScope["project_id"]
          >,
        }),
        ...(closePrefix.trim() !== "" && { external_id_prefix: closePrefix }),
      };

const anyProject = "any";

function Toggle({
  checked,
  disabled,
  onChange,
  children,
}: {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean, event: Event | undefined) => void;
  readonly children: ReactNode;
}) {
  return (
    <Label className="bulk-radio-chip">
      <Checkbox
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next, details) =>
          onChange(next === true, details.event)
        }
      >
        <CheckboxIndicator>
          <Icon name="check" />
        </CheckboxIndicator>
      </Checkbox>
      {children}
    </Label>
  );
}

/** What an Import does beyond its rows: the absent Tasks it cancels, and whether it removes Dependencies. */
export function ImportTasksOptions({
  options,
  projects,
  closing,
  disabled,
  onChange,
}: {
  readonly options: ImportOptions;
  readonly projects: readonly { readonly id: string; readonly name: string }[];
  /** How many Tasks Close missing may cancel: the file's own Tasks are taken out by the preview. */
  readonly closing: number;
  readonly disabled: boolean;
  readonly onChange: (options: ImportOptions, event: Event | undefined) => void;
}) {
  const project = projects.find(({ id }) => id === options.closeProjectId);
  return (
    <div className="import-options">
      <Toggle
        checked={options.addDependencies}
        disabled={disabled}
        onChange={(addDependencies, event) =>
          onChange({ ...options, addDependencies }, event)
        }
      >
        Keep Dependencies the file does not list
      </Toggle>
      <Toggle
        checked={options.closeMissing}
        disabled={disabled}
        onChange={(closeMissing, event) =>
          onChange({ ...options, closeMissing }, event)
        }
      >
        Close missing tracked Tasks ({closing} candidates)
      </Toggle>
      {options.closeMissing && (
        <div className="import-close-scope">
          <Select
            value={options.closeProjectId || anyProject}
            disabled={disabled}
            onValueChange={(next, details) =>
              onChange(
                {
                  ...options,
                  closeProjectId:
                    typeof next === "string" && next !== anyProject ? next : "",
                },
                details.event,
              )
            }
          >
            <SelectTrigger
              className="import-scope-select"
              aria-label="Close missing Tasks in Project"
              disabled={disabled}
            >
              <SelectValue>{project?.name ?? "Any Project"}</SelectValue>
              <Icon name="chevronDown" />
            </SelectTrigger>
            <SelectContent className="import-scope-options">
              {[{ id: anyProject, name: "Any Project" }, ...projects].map(
                ({ id, name }) => (
                  <SelectItem
                    key={id}
                    value={id}
                    className="import-scope-option"
                  >
                    <SelectItemText>{name}</SelectItemText>
                    <SelectItemIndicator>
                      <Icon name="check" />
                    </SelectItemIndicator>
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
          <Field name="import-close-prefix">
            <FieldLabel className="sr-only">
              Close missing Tasks whose external id starts with
            </FieldLabel>
            <Input
              className="import-scope-prefix"
              value={options.closePrefix}
              disabled={disabled}
              placeholder="External id starts with…"
              onValueChange={(closePrefix, details) =>
                onChange({ ...options, closePrefix }, details.event)
              }
            />
          </Field>
        </div>
      )}
    </div>
  );
}
