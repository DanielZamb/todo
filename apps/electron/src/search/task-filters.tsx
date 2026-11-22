import { formatTaskPredicate, type ProfileSnapshot } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import type { Token } from "@ui-sdk/react/token-input";
import { useState } from "react";
import { Icon } from "../shell/icons.tsx";
import { commitChips, filterChip } from "./search-input.ts";

const options = [
  {
    label: "Status",
    choices: [
      ["s:open", "Open"],
      ["s:closed", "Closed"],
    ],
  },
  {
    label: "Energy",
    choices: [
      ["e1", "1"],
      ["e2", "2"],
      ["e3", "3"],
      ["e4", "4"],
      ["e5", "5"],
    ],
  },
  {
    label: "Priority",
    choices: [
      ["p1", "P1"],
      ["p2", "P2"],
      ["p3", "P3"],
      ["p4", "P4"],
    ],
  },
  {
    label: "Dependencies",
    choices: [
      ["ready", "Ready"],
      ["blocked", "Blocked"],
    ],
  },
  {
    label: "Due",
    choices: [
      ["today", "Today"],
      ["tomorrow", "Tomorrow"],
    ],
  },
] as const;

export function TaskFilters({
  chips,
  projects,
  apply,
}: {
  chips: readonly Token[];
  projects: ProfileSnapshot["catalog"]["projects"];
  apply: (filters: readonly Token[], event: Event) => void;
}) {
  const [opened, setOpened] = useState(false);
  const [filters, setFilters] = useState(chips);
  const [words, setWords] = useState("");
  const [error, setError] = useState("");
  const groups = [
    ...options,
    ...(projects.length
      ? [
          {
            label: "Project",
            choices: projects.map(
              ({ id, name }) =>
                [formatTaskPredicate({ kind: "ProjectId", id }), name] as const,
            ),
          },
        ]
      : []),
  ];

  return (
    <Popover
      open={opened}
      onOpenChange={(open) => {
        setOpened(open);
        if (open) {
          setFilters(chips);
          setWords("");
          setError("");
        }
      }}
    >
      <PopoverTrigger
        className="shell-control task-toolbar-control task-filter-trigger"
        aria-label={
          chips.length ? `Filters, ${chips.length} active` : "Filters"
        }
      >
        <Icon name="filters" />
        <span className="task-filter-label">Filters</span>
        {chips.length > 0 && (
          <span className="task-filter-count">{chips.length}</span>
        )}
      </PopoverTrigger>
      <PopoverContent
        className="task-filter-popover"
        align="end"
        sideOffset={8}
        collisionPadding={12}
      >
        <PopoverTitle>Filter tasks</PopoverTitle>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const source = words.trim();
            const parsed = source ? parseFilterWords(source) : [];
            if (parsed === undefined) {
              setError("Enter complete filter words, such as p1 or s:closed.");
              return;
            }
            apply(
              [
                ...filters,
                ...parsed.filter(
                  (part) => !filters.some(({ value }) => value === part.value),
                ),
              ],
              event.nativeEvent,
            );
            setOpened(false);
          }}
        >
          <Input
            aria-label="Filter words"
            value={words}
            placeholder="Filter words"
            aria-invalid={Boolean(error) || undefined}
            onChange={(event) => {
              setWords(event.currentTarget.value);
              setError("");
            }}
          />
          {error && <p role="alert">{error}</p>}
          {groups.map(({ label, choices }) => (
            <fieldset key={label}>
              <legend>{label}</legend>
              <div>
                {label === "Status" && (
                  <Button
                    type="button"
                    className="shell-control"
                    aria-pressed={
                      !filters.some(({ value }) => value.startsWith("s:"))
                    }
                    onClick={() =>
                      setFilters((prior) =>
                        prior.filter(({ value }) => !value.startsWith("s:")),
                      )
                    }
                  >
                    All
                  </Button>
                )}
                {choices.map(([value, name]) => {
                  const selected = filters.some(
                    (filter) => filter.value === value,
                  );
                  return (
                    <Button
                      key={value}
                      type="button"
                      className="shell-control"
                      aria-pressed={selected}
                      onClick={() =>
                        setFilters((prior) => {
                          const other = prior.filter(
                            (filter) =>
                              !choices.some(([word]) => word === filter.value),
                          );
                          return selected
                            ? other
                            : [...other, filterChip(value, name)];
                        })
                      }
                    >
                      {name}
                    </Button>
                  );
                })}
              </div>
            </fieldset>
          ))}
          <footer>
            <Button
              type="button"
              className="shell-control"
              onClick={(event) => {
                apply([], event.nativeEvent);
                setOpened(false);
              }}
            >
              Clear all
            </Button>
            <PopoverClose className="shell-control">Cancel</PopoverClose>
            <Button type="submit" data-variant="solid">
              Apply
            </Button>
          </footer>
        </form>
      </PopoverContent>
    </Popover>
  );
}

function parseFilterWords(source: string) {
  const value = commitChips([source]);
  if (!value?.length || value.some((part) => typeof part === "string"))
    return undefined;
  return value.filter((part): part is Token => typeof part !== "string");
}
