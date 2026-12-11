import { describe, expect, it } from "vitest";
import { classifyGenerationFailure, generationCost } from "../generation-policy";

describe("generation charging policy", () => {
  it("charges the initial run and only the third and later explicit retries", () => {
    expect([0, 1, 2, 3, 4].map(generationCost)).toEqual([1, 0, 0, 1, 1]);
  });
  it("refunds provider/infrastructure failures but not cancellations or bad prompts", () => {
    expect(classifyGenerationFailure(new Error("provider unavailable")).refundable).toBe(true);
    expect(classifyGenerationFailure({ code: "CANCELLED" }).refundable).toBe(false);
    expect(classifyGenerationFailure({ code: "INVALID_PROMPT" }).refundable).toBe(false);
    expect(classifyGenerationFailure({ code: "SAFETY_REFUSAL" }).refundable).toBe(false);
  });
  it("does not expose provider errors or credentials in customer messages", () => {
    const failure = classifyGenerationFailure(new Error("secret API_TOKEN"));
    expect(failure.message).not.toContain("API_TOKEN");
    expect(failure.code).toBe("INFRASTRUCTURE_FAILED");
  });
});
