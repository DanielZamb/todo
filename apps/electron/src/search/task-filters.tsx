import { formatTaskPredicate, type ProfileSnapshot } from "@todo/client-core";
import type { InteractionCategory } from "@todo/profiler";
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
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Icon } from "../shell/icons.tsx";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import { commitChips } from "./search-input.ts";
import {
  filterCategoryForGroup,
  filterInteraction,
  toggleFilterChoice,
} from "./search-interactions.ts";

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

type TaskFiltersProps = {
  chips: readonly Token[];
  projects: ProfileSnapshot["catalog"]["projects"];
  tags?: ProfileSnapshot["catalog"]["tags"];
  compact?: boolean;
  profiler?: ShellProfiler;
  apply: (filters: readonly Token[], event: Event) => void;
};

function sameFilterTokens(left: readonly Token[], right: readonly Token[]) {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    const a = left[index];
    const b = right[index];
    if (
      a !== b &&
      (!a || !b || a.id !== b.id || a.value !== b.value || a.label !== b.label)
    )
      return false;
  }
  return true;
}

export function sameTaskFilterProps(
  previous: TaskFiltersProps,
  next: TaskFiltersProps,
) {
  return (
    sameFilterTokens(previous.chips, next.chips) &&
    Object.is(previous.projects, next.projects) &&
    Object.is(previous.tags, next.tags) &&
    Object.is(previous.compact, next.compact) &&
    Object.is(previous.profiler, next.profiler) &&
    Object.is(previous.apply, next.apply)
  );
}

export const TaskFilters = memo(function TaskFilters({
  chips,
  projects,
  tags = [],
  compact = false,
  profiler,
  apply,
}: TaskFiltersProps) {
  const [opened, setOpened] = useState(false);
  const [filters, setFilters] = useState(chips);
  const [words, setWords] = useState("");
  const [error, setError] = useState("");
  const receipt = useRef<ShellInteraction | undefined>(undefined);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closedByAction = useRef(false);

  useLayoutEffect(() => {
    const active = receipt.current;
    if (!active) return;
    receipt.current = undefined;
    triggerRef.current?.getBoundingClientRect();
    commitLayout(active, "completed");
  });

  useEffect(
    () => () => {
      receipt.current?.end("superseded");
      receipt.current = undefined;
    },
    [],
  );

  function startFilterReceipt(category: InteractionCategory, event?: Event) {
    receipt.current?.end("superseded");
    receipt.current = profiler?.startInteraction(category, {
      mode: compact ? "compact" : "full",
      input_kind: inputKind(event),
    });
  }

  const groups = useMemo(
    () =>
      !opened
        ? []
        : [
            ...options,
            ...(projects.length
              ? [
                  {
                    label: "Project",
                    choices: projects.map(
                      ({ id, name }) =>
                        [
                          formatTaskPredicate({ kind: "ProjectId", id }),
                          name,
                        ] as const,
                    ),
                  },
                ]
              : []),
            ...(tags.length
              ? [
                  {
                    label: "Tag",
                    choices: tags.map(
                      ({ id, name }) =>
                        [
                          formatTaskPredicate({ kind: "TagId", id }),
                          `#${name}`,
                        ] as const,
                    ),
                  },
                ]
              : []),
          ],
    [opened, projects, tags],
  );

  return (
    <Popover
      open={opened}
      onOpenChange={(open, details) => {
        if (open) {
          closedByAction.current = false;
          startFilterReceipt(filterInteraction.open, details?.event);
          setFilters(chips);
          setWords("");
          setError("");
        } else if (!closedByAction.current) {
          startFilterReceipt(filterInteraction.cancel, details?.event);
        }
        setOpened(open);
      }}
    >
      <PopoverTrigger
        ref={triggerRef}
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
        {opened && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const source = words.trim();
              const parsed = source ? parseFilterWords(source) : [];
              if (parsed === undefined) {
                setError(
                  "Enter complete filter words, such as p1 or s:closed.",
                );
                return;
              }
              closedByAction.current = true;
              apply(
                [
                  ...filters,
                  ...parsed.filter(
                    (part) =>
                      !filters.some(({ value }) => value === part.value),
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
                startFilterReceipt(filterInteraction.edit, event.nativeEvent);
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
                      onClick={(event) => {
                        startFilterReceipt(
                          filterInteraction.edit,
                          event.nativeEvent,
                        );
                        setFilters((prior) =>
                          prior.filter(({ value }) => !value.startsWith("s:")),
                        );
                      }}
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
                        onClick={(event) => {
                          startFilterReceipt(
                            filterCategoryForGroup(label),
                            event.nativeEvent,
                          );
                          setFilters((prior) =>
                            toggleFilterChoice(
                              prior,
                              value,
                              name,
                              choices,
                              label === "Tag",
                            ),
                          );
                        }}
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
                  closedByAction.current = true;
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
        )}
      </PopoverContent>
    </Popover>
  );
}, sameTaskFilterProps);

function parseFilterWords(source: string) {
  const value = commitChips([source]);
  if (!value?.length || value.some((part) => typeof part === "string"))
    return undefined;
  return value.filter((part): part is Token => typeof part !== "string");
}
