import { expect, test } from "vitest";
import { addDays, crossingDateLimits, followArrival, followDeparture, followEnd, newCrossingDeparture, newStayArrival, stayDateLimits } from "./dates.ts";

const trip = { startDate: "2026-07-04", endDate: "2026-07-18" };
const stay = (arrivalDate: string, departureDate: string) => ({ arrivalDate, departureDate });

test("a day later or earlier, also across the end of a month, a year and a leap day", () => {
  expect(addDays("2026-07-04", 1)).toBe("2026-07-05");
  expect(addDays("2026-07-31", 1)).toBe("2026-08-01");
  expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
  expect(addDays("2026-03-29", 1)).toBe("2026-03-30");
  expect(addDays("2026-08-01", -1)).toBe("2026-07-31");
  expect(addDays("2026-07-04", 0)).toBe("2026-07-04");
});

test("a date that is not one, or a result past year 9999, gives no date instead of throwing", () => {
  expect(addDays("20273-07-01", 1)).toBe("");
  expect(addDays("9999-12-31", 1)).toBe("");
  expect(addDays("9999-12-30", 1)).toBe("9999-12-31");
  expect(addDays("0000-01-01", -1)).toBe("");
  expect(addDays("", 1)).toBe("");
  expect(addDays("2026-13-01", 1)).toBe("");
  expect(followDeparture("20273-07-01", "")).toBe("");
  expect(followDeparture("9999-12-31", "")).toBe("");
  expect(followEnd("20273-07-01", "2026-07-18", 0)).toBe("2026-07-18");
  expect(stayDateLimits(trip, "20273-07-01").departureDate).toEqual({ min: "2026-07-04", max: "2026-07-18" });
});

test("the end of a trip follows its start: an empty or earlier end becomes the start, a later one stays", () => {
  expect(followEnd("2026-07-04", "", 0)).toBe("2026-07-04");
  expect(followEnd("2026-07-04", "2026-06-30", 0)).toBe("2026-07-04");
  expect(followEnd("2026-07-04", "2026-07-04", 0)).toBe("2026-07-04");
  expect(followEnd("2026-07-04", "2026-07-18", 0)).toBe("2026-07-18");
  // A start that is cleared moves nothing.
  expect(followEnd("", "2026-07-18", 0)).toBe("2026-07-18");
});

test("the departure of a stay follows its arrival: an empty, earlier or same-day departure becomes the day after", () => {
  expect(followDeparture("2026-07-08", "")).toBe("2026-07-09");
  expect(followDeparture("2026-07-08", "2026-07-05")).toBe("2026-07-09");
  expect(followDeparture("2026-07-08", "2026-07-08")).toBe("2026-07-09");
  expect(followDeparture("2026-07-31", "")).toBe("2026-08-01");
  expect(followDeparture("2026-07-08", "2026-07-12", trip)).toBe("2026-07-12");
  expect(followDeparture("", "2026-07-12", trip)).toBe("2026-07-12");
});

test("a departure is not moved beyond the trip's end: an arrival typed on the last day leaves it as it is", () => {
  expect(followDeparture("2026-07-17", "", trip)).toBe("2026-07-18");
  expect(followDeparture("2026-07-18", "", trip)).toBe("");
  expect(followDeparture("2026-07-18", "2026-07-10", trip)).toBe("2026-07-10");
});

test("a stay's dates are offered within the trip: the arrival up to the day before it ends, the departure from the day after the arrival", () => {
  expect(stayDateLimits(trip, "2026-07-08")).toEqual({
    arrivalDate: { min: "2026-07-04", max: "2026-07-17" },
    departureDate: { min: "2026-07-09", max: "2026-07-18" },
  });
  // Without an arrival the departure is offered from the day after the trip starts.
  expect(stayDateLimits(trip, "")).toEqual({
    arrivalDate: { min: "2026-07-04", max: "2026-07-17" },
    departureDate: { min: "2026-07-05", max: "2026-07-18" },
  });
});

test("a field never offers its first day after its last, nor a day outside the trip: then it starts when the trip starts", () => {
  // An arrival typed on the last day.
  expect(stayDateLimits(trip, "2026-07-18").departureDate).toEqual({ min: "2026-07-04", max: "2026-07-18" });
  // A trip of one day: both fields offer only that day.
  expect(stayDateLimits({ startDate: "2026-07-04", endDate: "2026-07-04" }, "")).toEqual({
    arrivalDate: { min: "2026-07-04", max: "2026-07-04" },
    departureDate: { min: "2026-07-04", max: "2026-07-04" },
  });
});

test("a trip without dates gives no limits, except the departure after the arrival", () => {
  expect(stayDateLimits(undefined, "")).toEqual({ arrivalDate: {}, departureDate: {} });
  expect(stayDateLimits({ startDate: "", endDate: "" }, "2026-07-08")).toEqual({
    arrivalDate: {},
    departureDate: { min: "2026-07-09" },
  });
});

test("a new stay arrives when the trip's last stay departs, else when the trip starts", () => {
  expect(newStayArrival(trip, [stay("2026-07-04", "2026-07-08"), stay("2026-07-12", "2026-07-15"), stay("2026-07-08", "2026-07-10")], [])).toBe(
    "2026-07-15",
  );
  expect(newStayArrival(trip, [], [])).toBe("2026-07-04");
  expect(newStayArrival(undefined, [], [])).toBe("");
});

test("a new stay gets no arrival when the trip's last stay departs on its last day, or when the trip has no night", () => {
  expect(newStayArrival(trip, [stay("2026-07-12", "2026-07-18")], [])).toBe("");
  expect(newStayArrival(trip, [stay("2026-07-12", "2026-07-17")], [])).toBe("2026-07-17");
  expect(newStayArrival({ startDate: "2026-07-04", endDate: "2026-07-04" }, [], [])).toBe("");
});

const crossing = (departureDate: string, arrivalDate: string) => ({ departureDate, arrivalDate });

test("a new stay arrives when the boat does that departs on the day it would start: after the trip's start or the last stay, and one boat after another", () => {
  const there = crossing("2026-07-04", "2026-07-05");
  expect(newStayArrival(trip, [], [there])).toBe("2026-07-05");
  // Two in a row, whatever order they come in, with a ferry within the day between them.
  expect(newStayArrival(trip, [], [crossing("2026-07-05", "2026-07-07"), crossing("2026-07-05", "2026-07-05"), there])).toBe("2026-07-07");
  expect(newStayArrival(trip, [stay("2026-07-05", "2026-07-09")], [there, crossing("2026-07-09", "2026-07-10")])).toBe("2026-07-10");
  // A boat within one day arrives on the day it departs.
  expect(newStayArrival(trip, [], [crossing("2026-07-04", "2026-07-04")])).toBe("2026-07-04");
});

test("a boat that departs on another day does not move a new stay, and one that arrives on the trip's last day leaves it no arrival", () => {
  expect(newStayArrival(trip, [], [crossing("2026-07-06", "2026-07-07")])).toBe("2026-07-04");
  expect(newStayArrival(trip, [stay("2026-07-05", "2026-07-09")], [crossing("2026-07-04", "2026-07-05"), crossing("2026-07-10", "2026-07-11")])).toBe("2026-07-09");
  expect(newStayArrival(trip, [stay("2026-07-05", "2026-07-17")], [crossing("2026-07-17", "2026-07-18")])).toBe("");
  expect(newStayArrival(undefined, [], [crossing("2026-07-04", "2026-07-05")])).toBe("");
});

test("a new crossing departs on the day the journey's last stay or crossing ends, else when the trip starts", () => {
  const stays = [stay("2026-07-05", "2026-07-08"), stay("2026-07-10", "2026-07-12")];
  expect(newCrossingDeparture(trip, [], [])).toBe("2026-07-04");
  expect(newCrossingDeparture(trip, stays, [])).toBe("2026-07-12");
  expect(newCrossingDeparture(trip, stays, [crossing("2026-07-04", "2026-07-05")])).toBe("2026-07-12");
  expect(newCrossingDeparture(trip, stays, [crossing("2026-07-13", "2026-07-14")])).toBe("2026-07-14");
  // Also on the trip's last day: a boat within that day still fits.
  expect(newCrossingDeparture(trip, [stay("2026-07-10", "2026-07-18")], [])).toBe("2026-07-18");
  expect(newCrossingDeparture(undefined, [], [])).toBe("");
});

test("a crossing's arrival follows its departure: empty or earlier, it becomes the day after, or the same day when that is beyond the trip's end", () => {
  expect(followArrival("2026-07-08", "", trip)).toBe("2026-07-09");
  expect(followArrival("2026-07-08", "2026-07-05", trip)).toBe("2026-07-09");
  expect(followArrival("2026-07-18", "2026-07-05", trip)).toBe("2026-07-18");
  expect(followArrival("2026-07-18", "")).toBe("2026-07-19");
  // The same day and later are left alone, and so is everything without a departure.
  expect(followArrival("2026-07-08", "2026-07-08", trip)).toBe("2026-07-08");
  expect(followArrival("2026-07-08", "2026-07-12", trip)).toBe("2026-07-12");
  expect(followArrival("", "2026-07-12", trip)).toBe("2026-07-12");
  expect(followArrival("", "", trip)).toBe("");
});

test("a crossing's dates are offered within the trip, the arrival from the departure on", () => {
  const days = { min: "2026-07-04", max: "2026-07-18" };
  expect(crossingDateLimits(trip, "")).toEqual({ departureDate: days, arrivalDate: days });
  expect(crossingDateLimits(trip, "2026-07-08")).toEqual({ departureDate: days, arrivalDate: { min: "2026-07-08", max: "2026-07-18" } });
  // A departure typed outside the trip: the arrival still offers only the trip's days.
  expect(crossingDateLimits(trip, "2026-07-20").arrivalDate).toEqual(days);
  expect(crossingDateLimits(trip, "2026-07-01").arrivalDate).toEqual(days);
  expect(crossingDateLimits(undefined, "2026-07-08")).toEqual({ departureDate: {}, arrivalDate: { min: "2026-07-08" } });
});
