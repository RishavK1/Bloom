import { describe, expect, it } from "vitest";
import { GENERATION_RECOVERY_CRON, PUBLICATION_RECOVERY_CRON } from "../recovery-schedules";

describe("recovery schedules", () => {
  it("keeps idle recovery cron cost bounded", () => {
    expect(GENERATION_RECOVERY_CRON).toBe("*/10 * * * *");
    expect(PUBLICATION_RECOVERY_CRON).toBe("*/5 * * * *");
  });
});
