import { serve } from "inngest/next";
import { inngest } from "@/inngest/client";
import { codeAgentFunction } from "@/inngest/functions";
import { generationRecoveryFunction } from "@/inngest/generation-recovery";
import { publishWebsiteFunction, publicationRecoveryFunction } from "@/inngest/publishing";

// A model turn and snapshot can outlast the short generic API default.
export const maxDuration = 300;

// Create an API that serves zero functions
export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [
    codeAgentFunction, generationRecoveryFunction, publishWebsiteFunction, publicationRecoveryFunction ],
});
