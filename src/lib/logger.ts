export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogFields = Record<string, unknown>;

export type LogSink = (line: string) => void;

export interface Logger {
  child(fields: LogFields): Logger;
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
}

interface LoggerOptions {
  base?: LogFields;
  sink?: LogSink;
  now?: () => Date;
}

function write(
  level: LogLevel,
  message: string,
  base: LogFields,
  fields: LogFields,
  sink: LogSink,
  now: () => Date,
) {
  sink(
    JSON.stringify({
      level,
      message,
      time: now().toISOString(),
      ...base,
      ...fields,
    }),
  );
}

/**
 * Structured logger used by the generation pipeline. Every run should bind a
 * `runId` via `.child({ runId })` so a single generation can be traced across
 * Inngest steps, provider calls and sandbox operations.
 */
export function createLogger(options: LoggerOptions = {}): Logger {
  const base = options.base ?? {};
  const sink = options.sink ?? ((line) => console.log(line));
  const now = options.now ?? (() => new Date());

  return {
    child(fields) {
      return createLogger({
        base: { ...base, ...fields },
        sink,
        now,
      });
    },
    debug(message, fields = {}) {
      write("debug", message, base, fields, sink, now);
    },
    info(message, fields = {}) {
      write("info", message, base, fields, sink, now);
    },
    warn(message, fields = {}) {
      write("warn", message, base, fields, sink, now);
    },
    error(message, fields = {}) {
      write("error", message, base, fields, sink, now);
    },
  };
}
