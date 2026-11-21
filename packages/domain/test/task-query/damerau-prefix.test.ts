import { expect, it } from "@effect/vitest";
import { TaskSearchWork } from "@todo/domain";
import { prefixMatcher } from "../../src/task-query/search/damerau-prefix.ts";
import {
  distancesByEdits,
  prefixDistances,
  unrestrictedDistance,
  wordsThrough,
} from "./edit-distance-reference.ts";

const alphabet = ["a", "b", "c"];

it("agrees with at most three single edits for every pair of words through length three", () => {
  const words = wordsThrough(alphabet, 3);
  let pairs = 0;
  for (const source of words) {
    const distances = distancesByEdits(source, alphabet, 3);
    for (const target of words) {
      const actual = unrestrictedDistance(
        Array.from(source),
        Array.from(target),
      );
      const expected = distances.get(target);
      if (actual !== expected)
        throw new Error(JSON.stringify({ source, target, actual, expected }));
      pairs++;
    }
  }
  expect(pairs).toBe(1_600);
  expect(unrestrictedDistance(["c", "a"], ["a", "b", "c"])).toBe(2);
});

it.each([0, 1, 2])(
  "agrees with every nonempty prefix through length four at budget %i",
  (budget) => {
    const words = wordsThrough(alphabet, 4);
    let pairs = 0;
    for (const query of words.slice(1)) {
      const matches = prefixMatcher(query, budget, new TaskSearchWork());
      for (const candidate of words) {
        const distances = prefixDistances(query, candidate);
        const expected = distances.some((distance) => distance <= budget);
        const actual = matches(candidate);
        if (actual !== expected)
          throw new Error(
            JSON.stringify({
              query,
              candidate,
              budget,
              distances,
              actual,
              expected,
            }),
          );
        pairs++;
      }
    }
    expect(pairs).toBe(14_520);
  },
);

it.each([
  ["caqrstuvw", "abcqrstuvwx", 2, true],
  ["abcqrstuvw", "caqrstuvwx", 2, true],
  ["abcde", "axbycdetail", 2, true],
  ["abcde", "ace", 2, true],
  ["abcde", "axbycdetail", 1, false],
  ["abcde", "ace", 1, false],
  ["abcde", "axbyczde", 2, false],
] as const)(
  "matches %s against %s at budget %i",
  (query, candidate, budget, expected) => {
    const matches = prefixMatcher(query, budget, new TaskSearchWork());
    expect(matches(candidate)).toBe(expected);
  },
);

const seed = 0x5ec0_a115;
const mixedAlphabet = Array.from("ac猫λσ𐐨𐐩é🙂");

it("agrees with the reference on longer mixed Unicode strings after seeded edits", () => {
  let state = seed;
  const draw = (limit: number) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  };
  const letter = () => mixedAlphabet[draw(mixedAlphabet.length)] ?? "a";
  const word = (length: number) => Array.from({ length }, letter);
  const editCounts = [0, 0, 0, 0];
  const outcomes = [0, 0, 0];
  for (let sample = 0; sample < 320; sample++) {
    const source = word(9 + draw(16));
    const edited = [...source];
    for (let edit = 0; edit < sample % 5; edit++) {
      const operation = draw(4);
      const position = draw(edited.length - 1);
      const first = edited[position] ?? "";
      const second = edited[position + 1] ?? "";
      if (operation === 0) edited.splice(position, 1, letter());
      if (operation === 1) edited.splice(position, 0, letter());
      if (operation === 2) edited.splice(position, 1);
      if (operation === 3) edited.splice(position, 2, second, first);
      editCounts[operation] = (editCounts[operation] ?? 0) + 1;
    }
    const query = source.join("");
    const candidate = edited.concat(word(draw(6))).join("");
    const distances = prefixDistances(query, candidate);
    for (const [budget, count] of outcomes.entries()) {
      const actual = prefixMatcher(
        query,
        budget,
        new TaskSearchWork(),
      )(candidate);
      const expected = distances.some((distance) => distance <= budget);
      if (actual !== expected)
        throw new Error(
          JSON.stringify({
            seed,
            sample,
            query,
            candidate,
            budget,
            distances,
            actual,
            expected,
          }),
        );
      if (actual) outcomes[budget] = count + 1;
    }
  }
  expect(editCounts.reduce((sum, count) => sum + count, 0)).toBe(640);
  expect(outcomes).toEqual([69, 141, 225]);
});
