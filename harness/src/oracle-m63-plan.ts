export type Kind =
  | "request"
  | "probe"
  | "m63-fixture"
  | "m63-files"
  | "m63-purge"
  | "snapshot-files"
  | "snapshot-manifest"
  | "m65-lookup-model"
  | "auth-rejections"
  | "auth-window"
  | "rejections"
  | "open"
  | "read";
type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json };
export type M63Plan = {
  readonly id: string;
  readonly kind: Kind;
  readonly method?: string;
  readonly segments?: readonly (string | null)[];
  readonly bearer?: string;
  readonly mode?: "preview" | "apply" | "corrupt" | "restore";
  /**
   * Input fields a step must carry exactly as planned (a literal path, the keys of a
   * query, a prefix form, who may see what). A null inside a pin is a slot an earlier
   * reply fills; a binding may reach a pinned field only through `free`.
   */
  readonly pins?: { readonly [key: string]: Json };
  /** Input pointers a binding may fill, under a pinned field. */
  readonly free?: readonly string[];
  /** Input fields a step must not carry (a body, say), by a literal or by a binding. */
  readonly absent?: readonly string[];
};

/** A plan with its pinned input fields. */
export const pinned = (
  planned: M63Plan,
  pins: { readonly [key: string]: Json },
  free: readonly string[] = [],
): M63Plan => ({ ...planned, pins, ...(free.length > 0 && { free }) });

/** A plan whose step must carry none of the named input fields. */
export const without = (
  planned: M63Plan,
  absent: readonly string[],
): M63Plan => ({ ...planned, absent });

export const plan = (
  id: string,
  kind: Kind,
  method?: string,
  segments?: readonly (string | null)[],
  bearer?: string,
  mode?: "preview" | "apply" | "corrupt" | "restore",
): M63Plan => ({
  id,
  kind,
  ...(method !== undefined && { method }),
  ...(segments !== undefined && { segments }),
  ...(bearer !== undefined && { bearer }),
  ...(mode !== undefined && { mode }),
});
