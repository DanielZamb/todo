import { expect, it } from "@effect/vitest";
import {
  derivePlanning,
  guardMinutes,
  localDay,
  type M56Planning,
  ranInPlanningDay,
  shiftDay,
} from "../src/m56-planning.ts";

const at = (instant: string) => new Date(instant);

it("derives the Planning days and the Honolulu instant from the clock in the zone", () => {
  expect(
    derivePlanning(at("2026-11-22T02:47:20.158Z"), "America/Bogota"),
  ).toEqual({
    zone: "America/Bogota",
    before: "2026-11-20",
    today: "2026-11-21",
    weekEnd: "2026-11-27",
    afterWeek: "2026-11-28",
    honoluluInput: "2026-11-21T23:55:00-10:00[Pacific/Honolulu]",
    honoluluStored: "2026-11-22T09:55:00Z",
    honoluluStoredMs: "2026-11-22T09:55:00.000Z",
  });
});

it("derives another day in another zone, across a leap day, a month and a year", () => {
  expect(
    derivePlanning(at("2028-02-26T15:00:00Z"), "Europe/Madrid"),
  ).toMatchObject({
    before: "2028-02-25",
    today: "2028-02-26",
    weekEnd: "2028-03-03",
    afterWeek: "2028-03-04",
    honoluluInput: "2028-02-26T23:55:00-10:00[Pacific/Honolulu]",
    honoluluStored: "2028-02-27T09:55:00Z",
  });
  expect(
    derivePlanning(at("2026-12-28T12:00:00Z"), "Asia/Tokyo"),
  ).toMatchObject({
    before: "2026-12-27",
    today: "2026-12-28",
    weekEnd: "2027-01-03",
    afterWeek: "2027-01-04",
    honoluluStored: "2026-12-29T09:55:00Z",
  });
});

it("names the local day, not the UTC day", () => {
  expect(
    derivePlanning(at("2026-11-21T23:00:00Z"), "Pacific/Kiritimati"),
  ).toMatchObject({
    today: "2026-11-22",
  });
  expect(localDay(at("2026-11-21T23:00:00Z"), "Pacific/Pago_Pago")).toBe(
    "2026-11-21",
  );
  expect(localDay(at("2026-11-22T03:00:00Z"), "Pacific/Pago_Pago")).toBe(
    "2026-11-21",
  );
  expect(shiftDay("2026-11-21", 7)).toBe("2026-11-28");
});

it("refuses to start with fewer than ten minutes left in the day, at the exact boundary", () => {
  // 23:50:00.000 in Bogota is 04:50:00.000Z on the next UTC day.
  expect(() =>
    derivePlanning(at("2026-11-22T04:50:00.000Z"), "America/Bogota"),
  ).not.toThrow();
  expect(() =>
    derivePlanning(at("2026-11-22T04:50:00.001Z"), "America/Bogota"),
  ).toThrow(
    `Fewer than ${guardMinutes} minutes remain in Planning day 2026-11-21`,
  );
  expect(() =>
    derivePlanning(at("2026-11-22T04:59:59.999Z"), "America/Bogota"),
  ).toThrow("Fewer than 10 minutes remain");
});

it("finds the end of a 25-hour and a 23-hour day", () => {
  // New York on 2026-11-01 repeats 01:00, so the day ends at 05:00Z on the 2nd.
  expect(() =>
    derivePlanning(at("2026-11-02T04:50:00.000Z"), "America/New_York"),
  ).not.toThrow();
  expect(() =>
    derivePlanning(at("2026-11-02T04:50:00.001Z"), "America/New_York"),
  ).toThrow("Fewer than 10 minutes remain");
  // On 2027-03-14 the clocks skip 02:00, so the day ends at 04:00Z on the 15th.
  expect(() =>
    derivePlanning(at("2027-03-15T03:50:00.000Z"), "America/New_York"),
  ).not.toThrow();
  expect(() =>
    derivePlanning(at("2027-03-15T03:50:00.001Z"), "America/New_York"),
  ).toThrow("Fewer than 10 minutes remain");
});

it("refuses a run that would reach the Honolulu due instant", () => {
  // Pago Pago is UTC-11: its day lasts until 11:00Z, but the due instant is 09:55Z.
  expect(() =>
    derivePlanning(at("2026-11-22T09:45:00.000Z"), "Pacific/Pago_Pago"),
  ).not.toThrow();
  expect(() =>
    derivePlanning(at("2026-11-22T09:45:00.001Z"), "Pacific/Pago_Pago"),
  ).toThrow("within 10 minutes of the run");
});

const planning: M56Planning = derivePlanning(
  at("2026-11-21T18:00:00Z"),
  "America/Bogota",
);

it("accepts a process that ran inside the day and before the due instant", () => {
  expect(
    ranInPlanningDay(
      planning,
      at("2026-11-21T18:00:00Z"),
      at("2026-11-21T18:00:05Z"),
    ),
  ).toBe(true);
  // 00:00:00.000 in Bogota is 05:00:00.000Z.
  expect(
    ranInPlanningDay(
      planning,
      at("2026-11-21T05:00:00.000Z"),
      at("2026-11-22T04:59:59.999Z"),
    ),
  ).toBe(true);
});

it("refuses a process that started before the day, ended after it, ran backwards or reached the due instant", () => {
  expect(
    ranInPlanningDay(
      planning,
      at("2026-11-21T04:59:59.999Z"),
      at("2026-11-21T18:00:00Z"),
    ),
  ).toBe(false);
  expect(
    ranInPlanningDay(
      planning,
      at("2026-11-21T18:00:00Z"),
      at("2026-11-22T05:00:00.000Z"),
    ),
  ).toBe(false);
  expect(
    ranInPlanningDay(
      planning,
      at("2026-11-21T18:00:05Z"),
      at("2026-11-21T18:00:00Z"),
    ),
  ).toBe(false);
  const west = derivePlanning(at("2026-11-22T05:00:00Z"), "Pacific/Pago_Pago");
  expect(
    ranInPlanningDay(
      west,
      at("2026-11-22T09:54:59.999Z"),
      at("2026-11-22T09:54:59.999Z"),
    ),
  ).toBe(true);
  expect(
    ranInPlanningDay(
      west,
      at("2026-11-22T09:54:59.999Z"),
      at("2026-11-22T09:55:00.000Z"),
    ),
  ).toBe(false);
});
