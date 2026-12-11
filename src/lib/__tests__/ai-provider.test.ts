import { afterEach, describe, expect, it, vi } from "vitest";

import { runAgentWithFallback } from "../ai-provider";

function createBuildAgent(shouldFail: (call: number) => Error | null) {
  let call = 0;

  return vi.fn(() => {
    call += 1;
    const current = call;

    return {
      run: vi.fn(async (input: string) => {
        const error = shouldFail(current);
        if (error) {
          throw error;
        }

        return {
          output: [{ type: "text" as const, content: `served-${current}:${input}` }],
        };
      }),
    };
  });
}

describe("runAgentWithFallback", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses only Gemini models when Perplexity has no key", async () => {
    vi.stubEnv("PERPLEXITY_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const buildAgent = createBuildAgent((call) =>
      call === 1 ? new Error("gemini down") : null,
    );

    const result = await runAgentWithFallback({
      buildAgent: buildAgent as never,
      input: "make a page",
      perplexityModels: ["sonar"],
      geminiModels: ["gemini-fast", "gemini-backup"],
    });

    expect(buildAgent).toHaveBeenCalledTimes(2);
    expect(result.output[0]).toMatchObject({
      content: "served-2:make a page",
    });
  });

  it("tries Perplexity first, then falls back to Gemini", async () => {
    vi.stubEnv("PERPLEXITY_API_KEY", "test-key");
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const buildAgent = createBuildAgent((call) =>
      call <= 2 ? new Error(`provider-${call} down`) : null,
    );

    const result = await runAgentWithFallback({
      buildAgent: buildAgent as never,
      input: "make a page",
      perplexityModels: ["sonar", "sonar-pro"],
      geminiModels: ["gemini-fast"],
    });

    expect(buildAgent).toHaveBeenCalledTimes(3);
    expect(result.output[0]).toMatchObject({
      content: "served-3:make a page",
    });
  });

  it("throws the last error when every provider fails", async () => {
    vi.stubEnv("PERPLEXITY_API_KEY", "test-key");
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const buildAgent = createBuildAgent(
      (call) => new Error(`provider-${call} down`),
    );

    await expect(
      runAgentWithFallback({
        buildAgent: buildAgent as never,
        input: "make a page",
        perplexityModels: ["sonar"],
        geminiModels: ["gemini-fast", "gemini-backup"],
      }),
    ).rejects.toThrow("provider-3 down");
    expect(buildAgent).toHaveBeenCalledTimes(3);
  });
});
