import type {
  ModelJsonInput,
  ModelPort,
  ModelTurnInput,
  ModelTurnResult,
} from "@/lib/ports/model";

export interface FakeModelPort extends ModelPort {
  readonly turns: ModelTurnInput[];
  readonly jsonCalls: ModelJsonInput[];
  readonly textCalls: Array<{ system: string; prompt: string }>;
}

export interface FakeModelOptions {
  supportsTools?: boolean;
  /** Responses returned in order. The last one repeats once exhausted. */
  turns?: ModelTurnResult[];
  /** Responses returned in order by generateJson. */
  json?: unknown[];
  /** Responses returned in order by generateText. */
  text?: string[];
}

function next<T>(items: T[], index: number, label: string): T {
  if (items.length === 0) {
    throw new Error(`Fake model has no ${label} responses configured`);
  }
  return items[Math.min(index, items.length - 1)];
}

/**
 * Scripted model used by unit and workflow tests. Every call is recorded so a
 * test can assert that retries do not repeat already-completed turns.
 */
export function createFakeModel(options: FakeModelOptions = {}): FakeModelPort {
  const turns: ModelTurnInput[] = [];
  const jsonCalls: ModelJsonInput[] = [];
  const textCalls: Array<{ system: string; prompt: string }> = [];

  return {
    supportsTools: options.supportsTools ?? true,
    turns,
    jsonCalls,
    textCalls,

    async runTurn(input) {
      turns.push(input);
      return next(options.turns ?? [], turns.length - 1, "turn");
    },

    async generateJson<T>(input: ModelJsonInput) {
      jsonCalls.push(input);
      return next(options.json ?? [], jsonCalls.length - 1, "json") as T;
    },

    async generateText(input) {
      textCalls.push(input);
      return next(options.text ?? [], textCalls.length - 1, "text");
    },
  };
}
