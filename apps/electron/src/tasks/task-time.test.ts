import { expect, it } from "@effect/vitest";
import { timeLabel } from "./task-time.ts";

const bogota = "America/Bogota";
const now = new Date("2026-11-21T15:00:00Z");
const date = (value: string) => ({ kind: "date", date: value }) as never;
const instant = (utc: string, time_zone: string) =>
  ({ kind: "instant", utc, time_zone }) as never;
const label = (value: never, zone = bogota, at = now) =>
  timeLabel(value, { zone, now: at });

it("shows month and day for a date in the current year", () => {
  expect(label(date("2026-11-21"))).toBe("November 21");
});

it("adds the year when the date is not in the current year", () => {
  expect(label(date("2027-01-05"))).toBe("January 5, 2027");
  expect(label(date("2025-12-31"))).toBe("December 31, 2025");
});

it("shows the time and no zone when the zone is the local one", () => {
  expect(label(instant("2026-11-21T15:00:00Z", bogota))).toBe(
    "November 21 at 10:00 AM",
  );
});

it("names the zone only when it is not the local one", () => {
  expect(label(instant("2026-11-21T15:00:00Z", bogota), "UTC")).toBe(
    "November 21 at 10:00 AM · America/Bogota",
  );
});

it("adds the year to a time in another year", () => {
  expect(label(instant("2027-01-05T14:00:00Z", bogota))).toBe(
    "January 5, 2027 at 9:00 AM",
  );
});

it("measures the current year in the local zone", () => {
  const lateDecember = new Date("2027-01-01T03:00:00Z");
  expect(label(date("2026-12-31"), bogota, lateDecember)).toBe("December 31");
  expect(label(date("2026-12-31"), "UTC", lateDecember)).toBe(
    "December 31, 2026",
  );
});
