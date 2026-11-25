import type { Cursor, ProfileCatalog } from "@todo/contract";
import type {
  CatalogFilterGroup,
  ListViewFilter,
  SearchMatch,
  SearchTooBroad,
  Task,
  TaskFilter,
  TaskFilterError,
  TaskListRequest,
  TaskShow,
  TypedFilterWord,
} from "@todo/domain";
import type { RequestOptions } from "../observation.ts";

type CatalogView = keyof ProfileCatalog["views"];
type CatalogGroup =
  | ProfileCatalog["views"][CatalogView][number]["name"]
  | "Dependency order"
  | "Lightest first";

type QueryView =
  | { readonly kind: "list"; readonly flags?: ListViewFilter }
  | { readonly kind: "catalog"; readonly name: CatalogView };

type QueryInput =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "mixed"; readonly source: string }
  | {
      readonly kind: "filter";
      readonly source: string;
      readonly text?: string;
    };

export type TaskQuery = {
  readonly view: QueryView;
  readonly order?: TaskListRequest["order"];
  readonly filter?: TaskFilter;
  readonly input?: QueryInput;
};

type Matches = {
  readonly search_matches?: readonly SearchMatch[];
};
export type TaskQueryRow = Task & Matches;
type ListRow = TaskShow & Matches;

type QueryCut = {
  readonly cursor: Cursor;
  readonly typedWords: readonly TypedFilterWord[];
  readonly text?: string;
};

export type TaskQueryResult =
  | (QueryCut & {
      readonly kind: "list";
      readonly tasks: readonly ListRow[];
    })
  | (QueryCut & {
      readonly kind: "catalog";
      readonly tasks: readonly TaskQueryRow[];
      readonly groups: readonly CatalogFilterGroup<CatalogGroup>[];
      readonly counts: ProfileCatalog["counts"];
    })
  | (QueryCut & { readonly kind: "too_broad"; readonly error: SearchTooBroad })
  | {
      readonly kind: "invalid_filter";
      readonly cursor: Cursor;
      readonly errors: readonly TaskFilterError[];
    };

export type TaskQueryOptions = RequestOptions & {
  /** Publish inside the current-cut fence. Render endpoints are observed by the host. */
  readonly publish?: (result: TaskQueryResult) => void;
  /** Independent query cancellation lane (defaults to `"default"`). */
  readonly lane?: string;
};
