import type { Task } from "./commands.ts";

// A Task's History is held once by the session, and two things draw it: the History tab of the detail panel ("watching":
// the entries load when the tab is chosen) and the full History view ("opened": from the tab's arrow, or from Compact's
// History row). Each asks for a read when the entries are not held yet and clears them when it is the last to leave. This
// is that coordination as pure steps, so every case has a literal test; the hook only carries the steps out.
export type Access = {
  readonly opened?: Task["id"];
  readonly watching?: Task["id"];
  // A read the tab, or the view, started and has not yet seen settle: its interaction is waiting to be drawn.
  readonly tabReading: boolean;
  readonly viewReading: boolean;
};

export type Facts = {
  // The Task being edited, or the one a recovery names.
  readonly target?: Task["id"];
  // History can be read: the session is connected, writable and not signing out.
  readonly allowed: boolean;
  // The entries the session holds, for any Task.
  readonly held?: { readonly task: Task["id"] };
};

export type Effect =
  | { readonly type: "read"; readonly task: Task["id"]; readonly for: Reader }
  | { readonly type: "abort"; readonly reader: Exclude<Reader, "retry"> }
  | { readonly type: "clear"; readonly task: Task["id"] };
export type Reader = "tab" | "view" | "retry";

export type Step = {
  readonly access: Access;
  readonly effects: readonly Effect[];
};

export const idle: Access = { tabReading: false, viewReading: false };

const stay = (access: Access): Step => ({ access, effects: [] });

// The History tab was chosen for the target.
export function watch(access: Access, { target, allowed, held }: Facts): Step {
  if (!target || !allowed || access.watching === target) return stay(access);
  // Someone holds the entries already (the view, loaded or loading): the tab draws them and reads nothing.
  if (held?.task === target) return stay({ ...access, watching: target });
  return {
    access: { ...access, watching: target, tabReading: true },
    effects: [{ type: "read", task: target, for: "tab" }],
  };
}

// Another tab was chosen, or the editor went away.
export function release(access: Access): Step {
  const { watching, opened, tabReading } = access;
  if (!watching) return stay(access);
  const next = { ...access, watching: undefined, tabReading: false };
  // The view, open on this Task, still needs the read and the entries.
  if (opened === watching) return stay(next);
  return {
    access: next,
    effects: [
      ...(tabReading ? [{ type: "abort", reader: "tab" } as const] : []),
      { type: "clear", task: watching },
    ],
  };
}

// The full view was asked for.
export function openView(
  access: Access,
  { target, allowed, held }: Facts,
): Step {
  if (!target || !allowed || access.viewReading || access.opened)
    return stay(access);
  const next = { ...access, opened: target, viewReading: true };
  if (access.watching === target && held?.task === target) return stay(next);
  return {
    access: next,
    effects: [{ type: "read", task: target, for: "view" }],
  };
}

// Back from the full view.
export function closeView(access: Access): Step {
  const { opened, watching } = access;
  if (!opened) return stay(access);
  const next = { ...access, opened: undefined, viewReading: false };
  // While the tab still watches this Task its read is not the view's to cancel, and its entries stay.
  if (watching === opened) return stay(next);
  return {
    access: next,
    effects: [
      { type: "abort", reader: "view" },
      { type: "clear", task: opened },
    ],
  };
}

// After each render: the entries the view needed went away (a reconnect, another Task) and the view closes; the entries
// the tab needed went with the connection and the tab reads them again.
export function reconcile(
  access: Access,
  { target, allowed, held }: Facts,
): Step {
  const { opened, watching } = access;
  if (opened && !(allowed && held?.task === opened && opened === target)) {
    const next = { ...access, opened: undefined, viewReading: false };
    return {
      access: next,
      effects: [
        { type: "abort", reader: "view" },
        ...(watching !== opened
          ? [{ type: "clear", task: opened } as const]
          : []),
      ],
    };
  }
  if (watching && watching === target && allowed && !held && !access.tabReading)
    return {
      access: { ...access, tabReading: true },
      effects: [{ type: "read", task: watching, for: "retry" }],
    };
  return stay(access);
}

export function retryRead(
  access: Access,
  { target, allowed, held, failed }: Facts & { readonly failed?: boolean },
): Step {
  if (!target || !allowed || (held && !failed)) return stay(access);
  if (access.opened === target) {
    return access.viewReading
      ? stay(access)
      : {
          access: { ...access, viewReading: true },
          effects: [{ type: "read", task: target, for: "view" }],
        };
  }
  if (access.watching === target) {
    return access.tabReading
      ? stay(access)
      : {
          access: { ...access, tabReading: true },
          effects: [{ type: "read", task: target, for: "tab" }],
        };
  }
  return stay(access);
}

export const tabSettled = (access: Access): Access =>
  access.tabReading ? { ...access, tabReading: false } : access;

export const viewSettled = (access: Access): Access =>
  access.viewReading ? { ...access, viewReading: false } : access;
