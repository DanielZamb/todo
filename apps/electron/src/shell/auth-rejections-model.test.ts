import { expect, it } from "@effect/vitest";
import type { AuthRejection } from "@todo/contract";
import { withNewest, withOlder } from "./auth-rejections-model.ts";

const rows = (...seqs: number[]) =>
  seqs.map((seq) => ({ seq }) as unknown as AuthRejection);
const page = (seqs: number[], next: number | null) =>
  ({ rejections: rows(...seqs), next_before: next }) as never;
const shown = (seqs: number[], nextBefore: number | null) => ({
  rows: rows(...seqs),
  nextBefore,
});

it("puts new refusals above the older pages already shown", () => {
  expect(withNewest(undefined, page([9, 7], 7))).toEqual(shown([9, 7], 7));
  const three = shown([9, 7, 5, 3], 3);
  expect(withNewest(three, page([9, 7], 7))).toBe(three);
  expect(withNewest(three, page([12, 9], 9))).toEqual(
    shown([12, 9, 7, 5, 3], 3),
  );
});

it("starts again when the newest page does not reach what is shown, or a restore went back", () => {
  expect(withNewest(shown([9, 7], 7), page([30, 28], 28))).toEqual(
    shown([30, 28], 28),
  );
  expect(withNewest(shown([9, 7], 7), page([4], null))).toEqual(
    shown([4], null),
  );
  expect(withNewest(shown([9, 7], 7), page([], null))).toEqual(shown([], null));
});

it("adds an older page once, and only under the rows it was asked for", () => {
  const two = shown([9, 7], 7);
  const four = withOlder(two, 7, page([5, 3], null));
  expect(four).toEqual(shown([9, 7, 5, 3], null));
  expect(withOlder(four, 7, page([5, 3], null))).toBe(four);
});
