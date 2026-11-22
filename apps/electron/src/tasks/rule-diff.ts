import {
  glyphSlots,
  presetNames,
  type RuleDraft,
  ruleDraft,
  type SeriesPreset,
  weekdayNames,
  weekdays,
} from "@todo/client-core";

// A Series rule drawn for the Conflict resolution view: the dialog's own glyph (`glyphSlots`, the seven days, or the
// 28 days of a monthly rule), the preset and the days named, and the RFC 5545 text in pieces. What is marked is what
// this side has that the other side does not, so a shared day or entry is never marked and a side that only lost
// something marks nothing.
export type RuleSide = {
  readonly preset: {
    readonly key: SeriesPreset;
    readonly name: string;
    readonly marked: boolean;
  };
  readonly slots: readonly { readonly on: boolean; readonly marked: boolean }[];
  // The days of a weekly rule, one name each (Mon, Tue, ...); empty for any other preset.
  readonly days: readonly { readonly name: string; readonly marked: boolean }[];
  // The RRULE split on `;` and `,` and put back together: BYDAY entries are told apart one by one.
  readonly tokens: readonly {
    readonly text: string;
    readonly marked: boolean;
  }[];
};

const entries = (rrule: string): ReadonlyMap<string, readonly string[]> =>
  new Map(
    rrule
      .split(";")
      .filter((part) => part !== "")
      .map((part) => {
        const [key = "", ...rest] = part.split("=");
        return [key, rest.join("=").split(",")] as const;
      }),
  );

function tokens(
  rrule: string,
  other: ReadonlyMap<string, readonly string[]>,
): RuleSide["tokens"] {
  const out: { text: string; marked: boolean }[] = [];
  const push = (text: string, marked: boolean) => {
    const last = out.at(-1);
    if (last && !last.marked && !marked) last.text += text;
    else out.push({ text, marked });
  };
  let first = true;
  for (const [key, values] of entries(rrule)) {
    push(`${first ? "" : ";"}${key}=`, false);
    first = false;
    values.forEach((value, index) => {
      if (index > 0) push(",", false);
      push(value, !other.get(key)?.includes(value));
    });
  }
  return out;
}

function slotsOf(draft: RuleDraft) {
  return glyphSlots(draft.preset, draft);
}

export function ruleSide(rrule: string, otherRrule: string): RuleSide {
  const draft = ruleDraft(rrule);
  const otherDraft = ruleDraft(otherRrule);
  const otherSlots = slotsOf(otherDraft);
  return {
    preset: {
      key: draft.preset,
      name: presetNames[draft.preset],
      marked: draft.preset !== otherDraft.preset,
    },
    slots: slotsOf(draft).map((on, slot) => ({
      on,
      marked: on && !otherSlots[slot],
    })),
    days:
      draft.preset === "weekly"
        ? weekdays
            .filter((day) => draft.days.includes(day))
            .map((day) => ({
              name: weekdayNames[day],
              marked: !(
                otherDraft.preset === "weekly" && otherDraft.days.includes(day)
              ),
            }))
        : [],
    tokens: tokens(rrule, entries(otherRrule)),
  };
}

// Both sides of a rule overlap, as the cards draw them.
export const ruleDiff = (mine: string, latest: string) => ({
  mine: ruleSide(mine, latest),
  latest: ruleSide(latest, mine),
});
