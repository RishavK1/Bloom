/**
 * ModelPort is the boundary between Bloom and any language-model provider.
 *
 * Production uses agent-kit / provider REST calls. Tests use a scripted fake so
 * the generation loop can be driven turn by turn without network access.
 */
export interface ModelTextPart {
  type: "text";
  text: string;
}

export interface ModelToolResultPart {
  type: "tool-result";
  toolCallId: string;
  name: string;
  result: unknown;
}

export type ModelMessage =
  | { role: "system" | "user" | "assistant"; content: string }
  | { role: "tool"; content: ModelToolResultPart[] };

export interface ModelToolSpec {
  name: string;
  description: string;
  parameters: unknown;
}

export interface ModelToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ModelTurnInput {
  system: string;
  messages: ModelMessage[];
  tools: ModelToolSpec[];
  maxTokens?: number;
}

export interface ModelTurnResult {
  text: string;
  toolCalls: ModelToolCall[];
  stopReason: "stop" | "tool-calls" | "length";
  usage?: { inputTokens: number; outputTokens: number };
}

export interface ModelJsonInput {
  system: string;
  prompt: string;
  schemaName: string;
}

export interface ModelPort {
  readonly supportsTools: boolean;
  runTurn(input: ModelTurnInput): Promise<ModelTurnResult>;
  generateJson<T>(input: ModelJsonInput): Promise<T>;
  generateText(input: { system: string; prompt: string }): Promise<string>;
}
