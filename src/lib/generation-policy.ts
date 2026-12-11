export const GENERATION_FREE_POINTS = 5;
export const GENERATION_PRO_POINTS = 100;
export const GENERATION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const generationUsageKey = (userId: string) => `rlflx:${userId}`;

/** Explicit user retries, not automatic delivery/step retries. */
export function generationCost(retryIndex: number): number {
  return retryIndex === 0 || retryIndex > 2 ? 1 : 0;
}

export interface GenerationFailure {
  code: string;
  message: string;
  refundable: boolean;
}

export class GenerationPolicyError extends Error {
  constructor(readonly code: "INVALID_PROMPT" | "SAFETY_REFUSAL" | "CANCELLED") {
    super(code);
    this.name = "GenerationPolicyError";
  }
}

export function classifyGenerationFailure(error: unknown): GenerationFailure {
  const code = error && typeof error === "object" && "code" in error ? error.code : null;
  if (code === "CANCELLED") {
    return { code, message: "Generation cancelled.", refundable: false };
  }
  if (code === "INVALID_PROMPT" || code === "SAFETY_REFUSAL") {
    return { code, message: "This request could not be generated. Try revising the prompt.", refundable: false };
  }
  return {
    code: "INFRASTRUCTURE_FAILED",
    message: "Generation failed because a service was unavailable. Any credit charged for this attempt has been refunded.",
    refundable: true,
  };
}

export class GenerationRequestError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "CONFLICT" | "BAD_REQUEST" | "TOO_MANY_REQUESTS",
    message: string,
  ) {
    super(message);
    this.name = "GenerationRequestError";
  }
}
