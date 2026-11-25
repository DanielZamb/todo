import type { ProfileSnapshot } from "@todo/client-core";
import {
  Combobox,
  ComboboxChip,
  ComboboxChipRemove,
  ComboboxChips,
  ComboboxContent,
  ComboboxCreate,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from "@ui-sdk/react/combobox";
import { useState } from "react";
import { Icon } from "../shell/icons.tsx";
import type { Task } from "./commands.ts";
import {
  mergePendingTagNames,
  normalizeNewTagNames,
  sameTagIds,
} from "./task-editor-metadata-state.ts";
import type { EditMetadata } from "./task-project-picker.tsx";
import "./task-pickers.css";

type CatalogTags = ProfileSnapshot["catalog"]["tags"];

export function TaskTagsPicker({
  value,
  tagNames,
  catalogTags,
  locked,
  onEdit,
}: {
  readonly value: Task["tags"];
  readonly tagNames?: readonly string[];
  readonly catalogTags: CatalogTags;
  readonly locked: boolean;
  readonly onEdit: EditMetadata;
}) {
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string>();
  const pendingNames = tagNames ?? [];

  const selectedTokens = [
    ...value.map((id) => `id:${id}`),
    ...pendingNames.map((name) => `new:${name}`),
  ];

  const labelFor = (token: string) => {
    if (token.startsWith("new:")) return token.slice(4);
    const id = token.startsWith("id:") ? token.slice(3) : token;
    return catalogTags.find((tag) => tag.id === id)?.name ?? id;
  };

  function handleTokensChange(
    nextTokens: readonly string[],
    event: Event | undefined,
  ) {
    if (locked) return;
    setError(undefined);
    const nextIds = nextTokens
      .filter((token) => token.startsWith("id:"))
      .map((token) => token.slice(3) as Task["tags"][number]);
    const nextPending = nextTokens
      .filter((token) => token.startsWith("new:"))
      .map((token) => token.slice(4));

    if (!sameTagIds(nextIds, value)) {
      onEdit("tags", nextIds, event);
    }
    const pendingChanged =
      nextPending.length !== pendingNames.length ||
      nextPending.some((name, index) => name !== pendingNames[index]);
    if (pendingChanged) {
      onEdit("tag_names", nextPending, event);
    }
  }

  function createTags(raw: string, event: Event | undefined) {
    const parsed = normalizeNewTagNames(
      raw,
      value.length + pendingNames.length,
    );
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError(undefined);
    const byName = new Map(
      catalogTags.map((tag) => [tag.name.toLowerCase(), tag]),
    );
    let nextIds = value;
    const unmatched: string[] = [];
    for (const name of parsed.names) {
      const existing = byName.get(name);
      if (existing) {
        if (!nextIds.includes(existing.id)) nextIds = [...nextIds, existing.id];
      } else {
        unmatched.push(name);
      }
    }
    if (nextIds !== value) onEdit("tags", nextIds, event);
    const selectedCatalogNames = new Set(
      nextIds
        .map((id) =>
          catalogTags.find((tag) => tag.id === id)?.name.toLowerCase(),
        )
        .filter((name): name is string => Boolean(name)),
    );
    const mergedPending = mergePendingTagNames(
      pendingNames,
      unmatched,
      selectedCatalogNames,
    );
    const pendingChanged =
      mergedPending.length !== pendingNames.length ||
      mergedPending.some((name, index) => name !== pendingNames[index]);
    if (pendingChanged) {
      onEdit("tag_names", mergedPending, event);
    }
    setQuery("");
  }

  const availableTags = catalogTags.filter((tag) => !value.includes(tag.id));

  return (
    <div className="task-picker-field" data-picker="tags">
      <Combobox
        multiple
        value={selectedTokens}
        itemToLabel={labelFor}
        query={query}
        onQueryChange={(next) => {
          setQuery(next);
          if (error) setError(undefined);
        }}
        disabled={locked}
        autoHighlight
        onValueChange={(next, details) => {
          if (!Array.isArray(next)) return;
          handleTokensChange(next, details?.event);
        }}
      >
        <div className="task-tags-control">
          <ComboboxChips className="task-tags-chips">
            <ComboboxValue>
              {(state) =>
                (state.value as string[]).map((token, index) => {
                  const chipLabel = state.labels[index] ?? labelFor(token);
                  return (
                    <ComboboxChip
                      key={token}
                      value={token}
                      className="task-tag-chip"
                      data-pending={token.startsWith("new:") ? "" : undefined}
                    >
                      <span>{chipLabel}</span>
                      <ComboboxChipRemove
                        className="task-tag-chip-remove"
                        aria-label={`Remove tag ${chipLabel}`}
                        disabled={locked}
                      >
                        <Icon name="close" />
                      </ComboboxChipRemove>
                    </ComboboxChip>
                  );
                })
              }
            </ComboboxValue>
            <ComboboxInput
              className="task-tags-input"
              aria-label="Add tag"
              placeholder="Add Tag"
              disabled={locked}
            />
          </ComboboxChips>
          <ComboboxTrigger
            type="button"
            className="task-tags-toggle"
            aria-label="Show tags"
            disabled={locked}
          >
            <Icon name="chevronDown" />
          </ComboboxTrigger>
        </div>
        <ComboboxContent
          className="task-picker-popover"
          align="start"
          sideOffset={6}
        >
          <ComboboxEmpty className="task-picker-empty">
            No matching tags.
          </ComboboxEmpty>
          <ComboboxList className="task-picker-list">
            {availableTags.map((tag) => (
              <ComboboxItem
                key={tag.id}
                className="task-picker-item"
                value={`id:${tag.id}`}
                label={tag.name}
              >
                <span>{tag.name}</span>
                <ComboboxItemIndicator>
                  <Icon name="check" />
                </ComboboxItemIndicator>
              </ComboboxItem>
            ))}
            <ComboboxCreate
              className="task-picker-create"
              minLength={1}
              onCreate={(raw) => createTags(raw, undefined)}
            >
              {(state) => (
                <>
                  <Icon name="add" />
                  <span>Create “{state.query.trim()}”</span>
                </>
              )}
            </ComboboxCreate>
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {error && (
        <p className="task-picker-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
