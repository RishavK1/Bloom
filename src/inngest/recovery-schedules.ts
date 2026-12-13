// Recovery crons run even when nobody uses Bloom. Inngest bills one execution
// per function run plus one per step, so a one-minute cron alone burns 2,880
// executions per day; the free plan includes 50,000 per month. These
// low-frequency fallbacks keep an idle app from exhausting that quota, while
// publishing and generation stay immediate because both are event-driven.
export const GENERATION_RECOVERY_CRON = "*/10 * * * *";
export const PUBLICATION_RECOVERY_CRON = "*/5 * * * *";
