import { describe, expect, it } from "vitest";

import { createLogger } from "../logger";

describe("createLogger", () => {
  it("emits structured JSON with base and call fields", () => {
    const lines: string[] = [];
    const logger = createLogger({
      base: { app: "bloom" },
      sink: (line) => lines.push(line),
      now: () => new Date("2026-12-11T10:00:00.000Z"),
    });

    logger.info("run started", { runId: "run_1", phase: "prepare" });

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toEqual({
      level: "info",
      message: "run started",
      time: "2026-12-11T10:00:00.000Z",
      app: "bloom",
      runId: "run_1",
      phase: "prepare",
    });
  });

  it("merges child fields and lets call fields win", () => {
    const lines: string[] = [];
    const logger = createLogger({
      base: { app: "bloom", runId: "run_1" },
      sink: (line) => lines.push(line),
    }).child({ phase: "generate", runId: "run_2" });

    logger.warn("slow turn", { phase: "turn-3" });

    expect(JSON.parse(lines[0])).toMatchObject({
      level: "warn",
      app: "bloom",
      runId: "run_2",
      phase: "turn-3",
    });
  });

  it("supports all four levels", () => {
    const levels: string[] = [];
    const logger = createLogger({
      sink: (line) => levels.push(JSON.parse(line).level),
    });

    logger.debug("d");
    logger.info("i");
    logger.warn("w");
    logger.error("e");

    expect(levels).toEqual(["debug", "info", "warn", "error"]);
  });
});
