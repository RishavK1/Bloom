import { describe, expect, it } from "vitest";

import { fixedClock, systemClock } from "../clock";

describe("clock", () => {
  it("returns the fixed instant and fresh Date instances", () => {
    const clock = fixedClock("2026-12-11T10:00:00.000Z");
    const first = clock.now();
    const second = clock.now();

    expect(first.toISOString()).toBe("2026-12-11T10:00:00.000Z");
    expect(second.toISOString()).toBe("2026-12-11T10:00:00.000Z");
    expect(first).not.toBe(second);
  });

  it("returns the current time for the system clock", () => {
    const before = Date.now();
    const now = systemClock.now().getTime();
    const after = Date.now();

    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(after);
  });
});
