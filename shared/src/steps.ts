import type { CrossingDates } from "./crossings.ts";
import type { StayDates } from "./stays.ts";

// The one date rule of the journey's steps, stays and crossings. Dates written as `2026-07-04` sort
// as text, so they are compared as text.

/** A step of the journey: the day it starts and the day it ends. */
export type Step = { start: string; end: string };

type TripDates = { startDate: string; endDate: string };

export const stayStep = (stay: StayDates): Step => ({ start: stay.arrivalDate, end: stay.departureDate });

export const crossingStep = (crossing: CrossingDates): Step => ({ start: crossing.departureDate, end: crossing.arrivalDate });

export const insideTrip = (step: Step, trip: TripDates) => step.start >= trip.startDate && step.end <= trip.endDate;

/**
 * Two steps conflict when each starts before the other ends, so a night belongs to one step only. A
 * step within one day may be on a day another starts or ends, not in the middle of it.
 */
export const conflicts = (step: Step, others: Step[]) => others.some((other) => step.start < other.end && other.start < step.end);
