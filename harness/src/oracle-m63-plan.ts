export type Kind =
  | "request"
  | "probe"
  | "m63-fixture"
  | "m63-files"
  | "m63-purge"
  | "snapshot-files"
  | "snapshot-manifest";
export type M63Plan = {
  readonly id: string;
  readonly kind: Kind;
  readonly method?: string;
  readonly segments?: readonly (string | null)[];
  readonly bearer?: string;
  readonly mode?: "preview" | "apply" | "corrupt" | "restore";
};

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
