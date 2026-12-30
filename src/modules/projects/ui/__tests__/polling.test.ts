import { describe, expect, it } from "vitest";

import { hasActiveGeneration, MESSAGE_POLL_INTERVAL_MS, PREVIEW_POLL_INTERVAL_MS } from "../polling";

describe("workspace polling", () => {
    it("polls messages only while a generation run is queued or running", () => {
        expect(hasActiveGeneration([])).toBe(false);
        expect(hasActiveGeneration([{ run: null }, {}])).toBe(false);
        expect(hasActiveGeneration([{ run: { status: "SUCCEEDED" } }])).toBe(false);
        expect(hasActiveGeneration([{ run: { status: "FAILED" } }])).toBe(false);
        expect(hasActiveGeneration([{ run: { status: "QUEUED" } }])).toBe(true);
        expect(hasActiveGeneration([{ run: { status: "SUCCEEDED" } }, { run: { status: "RUNNING" } }])).toBe(true);
    });

    it("polls while the submitted user message's inputRun is active", () => {
        expect(hasActiveGeneration([{ run: null, inputRun: null }])).toBe(false);
        expect(hasActiveGeneration([{ inputRun: { status: "SUCCEEDED" } }])).toBe(false);
        expect(hasActiveGeneration([{ inputRun: { status: "FAILED" } }])).toBe(false);
        expect(hasActiveGeneration([{ run: null, inputRun: { status: "QUEUED" } }])).toBe(true);
        expect(hasActiveGeneration([
            { run: { status: "SUCCEEDED" } },
            { run: null, inputRun: { status: "RUNNING" } },
        ])).toBe(true);
    });

    it("keeps idle polling off and preview refresh infrequent", () => {
        expect(MESSAGE_POLL_INTERVAL_MS).toBe(3000);
        expect(PREVIEW_POLL_INTERVAL_MS).toBe(300000);
    });
});
