import { expect, it } from "@effect/vitest";
import { createSearchSlot } from "./search-slot.ts";

const element = (name: string) => ({ name }) as unknown as HTMLElement;

it("a place offered by the editor's bar is told to the field once, and taken back when the bar goes", () => {
  const slot = createSearchSlot();
  const seen: Array<HTMLElement | null> = [];
  const stop = slot.subscribe(() => seen.push(slot.current()));
  const bar = element("bar");
  expect(slot.current()).toBeNull();
  slot.place(bar);
  slot.place(bar);
  slot.place(null);
  expect(seen).toEqual([bar, null]);
  stop();
  slot.place(bar);
  expect(seen).toHaveLength(2);
  expect(slot.current()).toBe(bar);
});
