/** Poll only while a generation is in flight; an idle workspace must not burn Hobby CPU. */
export const MESSAGE_POLL_INTERVAL_MS = 3000;

/** The standalone preview is a stable URL, so it can catch up slowly and on focus. */
export const PREVIEW_POLL_INTERVAL_MS = 5 * 60 * 1000;

const ACTIVE_RUN_STATUSES = new Set(["QUEUED", "RUNNING"]);

export function hasActiveGeneration(
    messages: ReadonlyArray<{
        run?: { status: string } | null;
        inputRun?: { status: string } | null;
    }> | undefined
): boolean {
    return Boolean(messages?.some(message =>
        (message.run && ACTIVE_RUN_STATUSES.has(message.run.status)) ||
        (message.inputRun && ACTIVE_RUN_STATUSES.has(message.inputRun.status))
    ));
}
