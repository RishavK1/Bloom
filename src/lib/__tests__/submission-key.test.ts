import { describe, expect, it, vi } from "vitest";
import { submissionKey } from "../submission-key";

describe("submission keys", () => {
  it("retains the id for the same payload and rotates it for a changed intent", () => {
    const uuid = vi.fn().mockReturnValueOnce("one").mockReturnValueOnce("two");
    const first = submissionKey(null, "payload", uuid);
    expect(submissionKey(first, "payload", uuid)).toBe(first);
    expect(submissionKey(first, "changed", uuid).id).toBe("two");
    expect(uuid).toHaveBeenCalledTimes(2);
  });
});
