import { expect, it } from "@effect/vitest";
import {
  fieldWords,
  matchTaskSearch,
  matchTaskSearchSteps,
  parseTaskSearch,
  type TaskSearchExecution,
  TaskSearchWork,
} from "@todo/domain";

function finish<Result>(steps: Generator<void, Result>): Result {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

function counters(work: TaskSearchWork) {
  return {
    preparedUnits: work.preparedUnits,
    damerauCells: work.damerauCells,
    clauseVisits: work.clauseVisits,
    units: work.units,
  };
}

const title = "😀 Cafe\u0301";
const description = "Straße pay rent";
const mixedClauses = parseTaskSearch('strase cafe -draft -"pay ret" "pay re');

it.each([1, 7, 512])(
  "charges the same cumulative work with preparation chunk size %i",
  (chunkSize) => {
    const prepare = (value: string) => fieldWords(value, chunkSize);
    const preparedTitle = finish(prepare(title));
    const preparedDescription = finish(prepare(description));
    for (const task of [
      { title, description },
      { title: preparedTitle, description },
      { title, description: preparedDescription },
      { title: preparedTitle, description: preparedDescription },
    ]) {
      const execution = { work: new TaskSearchWork(53.4), prepare };
      for (const count of [1, 2]) {
        expect(matchTaskSearch(task, mixedClauses, execution)).toEqual({
          accepted: true,
          matches: [
            { field: "title", start: 3, end: 8 },
            { field: "description", start: 0, end: 6 },
            { field: "description", start: 7, end: 10 },
            { field: "description", start: 11, end: 15 },
          ],
        });
        expect(counters(execution.work)).toEqual({
          preparedUnits: count * 23,
          damerauCells: count * 17,
          clauseVisits: count * 20,
          units: count * 26.7,
        });
      }
      expect(() => matchTaskSearch(task, mixedClauses, execution)).toThrow(
        expect.objectContaining({ code: "search_too_broad", work: 60.4 }),
      );
      expect(counters(execution.work)).toEqual({
        preparedUnits: 53,
        damerauCells: 34,
        clauseVisits: 40,
        units: 60.4,
      });
    }
  },
);

it.each(["z", '"z"'])(
  "yields after 512 visits for %s and resumes another run independently",
  (query) => {
    const title = `${"x ".repeat(512)}z`;
    const clauses = parseTaskSearch(query);
    const preparedTitle = finish(fieldWords(title));
    const stoppedWork = new TaskSearchWork();
    const survivorWork = new TaskSearchWork();
    const stopped = matchTaskSearchSteps(
      { title: preparedTitle, description: null },
      clauses,
      { work: stoppedWork, prepare: fieldWords },
    );
    const survivor = matchTaskSearchSteps(
      { title, description: null },
      clauses,
      { work: survivorWork, prepare: fieldWords },
    );
    const suspension = { done: false, value: undefined };
    expect(stopped.next()).toEqual(suspension);
    expect(counters(stoppedWork)).toEqual({
      preparedUnits: 1025,
      damerauCells: 0,
      clauseVisits: 512,
      units: 1076.2,
    });
    for (let checkpoint = 0; checkpoint < 4; checkpoint++) {
      expect(survivor.next()).toEqual(suspension);
      expect(counters(survivorWork)).toEqual({
        preparedUnits: 0,
        damerauCells: 0,
        clauseVisits: 0,
        units: 0,
      });
    }
    expect(survivor.next()).toEqual(suspension);
    expect(counters(survivorWork)).toEqual(counters(stoppedWork));

    const cancelled = { accepted: false, matches: [] } satisfies ReturnType<
      typeof matchTaskSearch
    >;
    expect(stopped.return(cancelled)).toEqual({ done: true, value: cancelled });
    expect(survivor.next()).toEqual({
      done: true,
      value: {
        accepted: true,
        matches: [{ field: "title", start: 1024, end: 1025 }],
      },
    });
    expect(stopped.next()).toEqual({ done: true, value: undefined });
    expect(counters(stoppedWork)).toEqual({
      preparedUnits: 1025,
      damerauCells: 0,
      clauseVisits: 512,
      units: 1076.2,
    });
    expect(counters(survivorWork)).toEqual({
      preparedUnits: 1025,
      damerauCells: 0,
      clauseVisits: 513,
      units: 1076.3,
    });
  },
);

it("closes a suspended description after charging only the completed title", () => {
  const calls: string[] = [];
  const execution: TaskSearchExecution = {
    work: new TaskSearchWork(),
    *prepare(value) {
      calls.push(`start:${value[0]}`);
      try {
        return yield* fieldWords(value, 1);
      } finally {
        calls.push(`close:${value[0]}`);
      }
    },
  };
  const steps = matchTaskSearchSteps(
    { title: "z", description: "a".repeat(513) },
    parseTaskSearch("z"),
    execution,
  );
  for (let checkpoint = 0; checkpoint < 3; checkpoint++)
    expect(steps.next()).toEqual({ done: false, value: undefined });
  expect(calls).toEqual(["start:z", "close:z", "start:a"]);
  expect(execution.work.units).toBe(1);
  steps.return({ accepted: false, matches: [] });
  expect(steps.next()).toEqual({ done: true, value: undefined });
  expect(calls).toEqual(["start:z", "close:z", "start:a", "close:a"]);
  expect(execution.work.units).toBe(1);
});
