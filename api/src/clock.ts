/** The API's clock. Tests shift it forward to make invitations and sessions expire without waiting. */
export function createClock(systemNow: () => number = Date.now) {
  let shiftedMs = 0;
  return {
    now: () => new Date(systemNow() + shiftedMs),
    shift: (ms: number) => {
      shiftedMs += ms;
    },
    reset: () => {
      shiftedMs = 0;
    },
  };
}

export type Clock = ReturnType<typeof createClock>;
