/**
 * Clock keeps time-dependent decisions (sandbox expiry, refund windows,
 * retry timestamps) testable.
 */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};

export function fixedClock(at: Date | string | number): Clock {
  const fixed = new Date(at);
  return {
    now: () => new Date(fixed.getTime()),
  };
}
