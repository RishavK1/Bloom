import {
  createAgent,
  createNetwork,
  createState,
  createTool,
  gemini,
  type Message,
  type Tool,
} from "@inngest/agent-kit";
import { z } from "zod";

import { e2bSandboxPort } from "../lib/adapters/e2b-sandbox";
import {
  GEMINI_FAST_MODELS,
  GEMINI_PRIMARY_MODELS,
  PERPLEXITY_FAST_MODELS,
  PERPLEXITY_PRIMARY_MODELS,
} from "../lib/ai-models";
import { perplexity, runAgentWithFallback } from "../lib/ai-provider";
import { prisma } from "../lib/db";
import {
  normalizeProjectPath,
  resolveBaseFragment,
} from "../lib/fragments";
import { restoreFragment } from "../lib/restore-fragment";
import { createRunsRepository } from "../lib/runs";
import { GenerationPolicyError } from "../lib/generation-policy";
import { createLogger, type Logger } from "../lib/logger";
import type { SandboxHandle, SandboxPort } from "../lib/ports/sandbox";
import {
  cleanupTemplateArtifacts,
  SANDBOX_TEMPLATE,
  SANDBOX_TIMEOUT_MS,
} from "../lib/sandbox-template";
import { captureSnapshot } from "../lib/snapshot";
import { FRAGMENT_TITLE_PROMPT, PROMPT, RESPONSE_PROMPT } from "../prompt";
import { lastAssistantTextMessageContent } from "./utils";
import { assertBuilderPath, BUILDER_INSTRUCTIONS } from "../lib/builder-policy";
import { installStarter, startStarterPreview } from "../lib/starter";
import { checkPreviewHealth } from "../lib/preview-health";

interface AgentState {
  summary: string;
  files: { [path: string]: string };
}

export interface RunCodeAgentInput {
  projectId: string;
  value: string;
  fragmentId?: string | null;
  runId?: string;
}

export interface RunCodeAgentResult {
  files: Record<string, string>;
  response: string;
  sandboxUrl: string;
  sandboxId: string;
  sandboxExpiresAt: string;
  snapshotComplete: boolean;
  summary: string;
  title: string;
}

export interface RunCodeAgentDeps {
  sandboxPort: SandboxPort;
  db: Pick<typeof prisma, "fragment" | "message">;
}

const defaultDeps: RunCodeAgentDeps = {
  sandboxPort: e2bSandboxPort,
  db: prisma,
};

function shouldUseToolAgent() {
  return process.env.VERCEL !== "1";
}

const EXISTING_PROJECT_CONTEXT = `
# EXISTING PROJECT

This sandbox already contains the current project, seeded from the fragment the user selected.
Before editing, use read_files to inspect app/page.tsx and any related files.
Update the existing app for the latest request instead of starting over, unless the user explicitly asks for a rewrite.
`;
const FILE_GENERATION_RESPONSE_SCHEMA = z.object({
  files: z.array(
    z.object({
      content: z.string(),
      path: z.string(),
    })
  ),
  response: z.string(),
  summary: z.string(),
  title: z.string(),
});

function getGeminiResponseText(payload: unknown) {
  const safety = payload as {
    promptFeedback?: { blockReason?: string };
    candidates?: Array<{ finishReason?: string }>;
  };
  if (safety?.promptFeedback?.blockReason ||
      ["SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST"].includes(safety?.candidates?.[0]?.finishReason ?? "")) {
    throw new GenerationPolicyError("SAFETY_REFUSAL");
  }
  const text = (payload as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string }>;
      };
    }>;
  })?.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!text) {
    throw new Error("Gemini returned an empty response");
  }

  return text;
}

function getGeminiErrorMessage(payload: unknown) {
  const message = (payload as { error?: { message?: string } })?.error?.message;
  return message || "Gemini request failed";
}

function getPerplexityResponseText(payload: unknown) {
  const text = (payload as {
    choices?: Array<{ message?: { content?: string } }>;
  })?.choices?.[0]?.message?.content;

  if (!text) {
    throw new Error("Perplexity returned an empty response");
  }

  return text;
}

function getPerplexityErrorMessage(payload: unknown) {
  const message = (payload as { error?: { message?: string } })?.error?.message;
  return message || "Perplexity request failed";
}

const FILE_GENERATION_JSON_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    title: { type: "string" },
    response: { type: "string" },
    files: {
      type: "array",
      items: {
        type: "object",
        properties: {
          path: { type: "string" },
          content: { type: "string" },
        },
        required: ["path", "content"],
      },
    },
  },
  required: ["summary", "title", "response", "files"],
};

async function fetchPerplexityJson(model: string, prompt: string) {
  const response = await fetch("https://api.perplexity.ai/chat/completions", {
    signal: AbortSignal.timeout(45000),
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.PERPLEXITY_API_KEY}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      response_format: {
        type: "json_schema",
        json_schema: { schema: FILE_GENERATION_JSON_SCHEMA },
      },
    }),
  });

  const payload = await response.json();
  if (!response.ok) {
    throw new Error(getPerplexityErrorMessage(payload));
  }

  return getPerplexityResponseText(payload);
}

async function fetchGeminiJson(model: string, prompt: string) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
    {
      signal: AbortSignal.timeout(45000),
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [{ text: prompt }],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
        },
      }),
    }
  );

  const payload = await response.json();
  if (!response.ok) {
    throw new Error(getGeminiErrorMessage(payload));
  }

  return getGeminiResponseText(payload);
}

function sanitizeGeneratedFile(path: string, content: string) {
  if (!/\.tsx?$/.test(path)) {
    return content;
  }

  const lines = content.split("\n");
  const filteredLines: string[] = [];
  let hasUseClient = false;

  for (const line of lines) {
    const normalized = line.trim().replace(/;$/, "");
    if (normalized === '"use client"' || normalized === "'use client'") {
      if (hasUseClient) {
        continue;
      }
      hasUseClient = true;
      filteredLines.push(`'use client'`);
      continue;
    }
    filteredLines.push(line);
  }

  return filteredLines.join("\n");
}

async function generateFilesWithoutTools({
  db,
  projectId,
  sandbox,
  value,
  existingFiles,
}: {
  db: Pick<typeof prisma, "message">;
  projectId: string;
  sandbox: SandboxHandle;
  value: string;
  existingFiles: Record<string, string>;
}) {
  const previousMessages = await db.message.findMany({
    where: {
      projectId,
    },
    orderBy: {
      createdAt: "asc",
    },
    take: 10,
  });

  const existingFilesJson =
    Object.keys(existingFiles).length > 0
      ? JSON.stringify(existingFiles, null, 2)
      : "{}";

  const conversation = previousMessages
    .map((message) => `${message.role}: ${message.content}`)
    .join("\n");

  const prompt = `You are generating files for the platform-managed Next.js App Router project.
${BUILDER_INSTRUCTIONS}

Return only valid JSON matching this shape:
{
  "summary": "<task_summary>short technical summary</task_summary>",
  "title": "Short Title",
  "response": "Short user-facing response",
  "files": [
    { "path": "app/page.tsx", "content": "file contents" }
  ]
}

Rules:
- All file paths must be relative.
- Must include app/page.tsx.
- Use TypeScript/TSX; app/globals.css may define shared theme tokens.
- Use installed Tailwind CSS tooling and shared project tokens, without new CSS frameworks or plugins.
- Do not use package installation or external image URLs.
- Keep the app small but polished and functional.
- If using React hooks or event handlers, app/page.tsx must start with 'use client' on the first line.
- You may add 1 to 4 files total.
- Reuse and update the existing files when it makes sense.

Conversation:
${conversation || "No previous messages."}

Existing files from the base fragment:
${existingFilesJson}

Latest user request:
${value}`;

  const perplexityModels = process.env.PERPLEXITY_API_KEY
    ? [...new Set([...PERPLEXITY_PRIMARY_MODELS, ...PERPLEXITY_FAST_MODELS])]
    : [];
  const geminiModels = [...new Set([...GEMINI_PRIMARY_MODELS, ...GEMINI_FAST_MODELS])];

  const attempts: Array<{ label: string; run: () => Promise<string> }> = [
    ...perplexityModels.map((model) => ({
      label: `perplexity:${model}`,
      run: () => fetchPerplexityJson(model, prompt),
    })),
    ...geminiModels.map((model) => ({
      label: `gemini:${model}`,
      run: () => fetchGeminiJson(model, prompt),
    })),
  ];

  let lastError: unknown;

  for (const attempt of attempts) {
    try {
      const parsed = FILE_GENERATION_RESPONSE_SCHEMA.parse(
        JSON.parse(await attempt.run())
      );
      console.log(`[generateFilesWithoutTools] served by ${attempt.label}`);

      const fileMap: Record<string, string> = {};
      const paths = parsed.files.map(file => {
        assertBuilderPath(file.path);
        return normalizeProjectPath(file.path);
      });
      for (const [index, file] of parsed.files.entries()) {
        const path = paths[index];
        const sanitizedContent = sanitizeGeneratedFile(path, file.content);
        await sandbox.writeFiles({ [path]: sanitizedContent });
        fileMap[path] = sanitizedContent;
      }

      return {
        files: fileMap,
        response: parsed.response,
        summary: parsed.summary,
        title: parsed.title,
      };
    } catch (error) {
      if (error instanceof GenerationPolicyError) throw error;
      console.log(`[generateFilesWithoutTools] ${attempt.label} failed: ${error instanceof Error ? error.message : String(error)}`);
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function runCodeGenerationAttempt({
  baseFileCount,
  db,
  model,
  projectId,
  sandbox,
  value,
}: {
  baseFileCount: number;
  db: Pick<typeof prisma, "message">;
  model: ReturnType<typeof gemini> | ReturnType<typeof perplexity>;
  projectId: string;
  sandbox: SandboxHandle;
  value: string;
}) {
  const previousMessages = await db.message.findMany({
    where: {
      projectId,
    },
    orderBy: {
      createdAt: "desc",
    },
    take: 7,
  });

  const formattedMessages: Message[] = previousMessages
    .map((message) => ({
      type: "text" as const,
      role: message.role === "ASSISTANT" ? "assistant" as const : "user" as const,
      content: message.content,
    }))
    .reverse();

  const state = createState<AgentState>(
    {
      summary: "",
      files: {},
    },
    {
      messages: formattedMessages,
    }
  );

  const codeAgent = createAgent<AgentState>({
    name: "code-agent",
    description: "An expert coding agent",
    system:
      baseFileCount > 0
        ? `${PROMPT}\n${EXISTING_PROJECT_CONTEXT}`
        : PROMPT,
    model,
    tools: [
      createTool({
        name: "CreateOrUpdateFiles",
        description: "Create or update files in the sandbox",
        parameters: z.object({
          files: z.array(
            z.object({
              content: z.string(),
              path: z.string(),
            })
          ),
        }),
        handler: async ({ files }, { network }: Tool.Options<AgentState>) => {
          if (!network) {
            throw new Error("Network state unavailable");
          }

          const updateFiles = network.state.data.files || {};
          const filesToWrite: Record<string, string> = {};

          for (const file of files) assertBuilderPath(file.path);
          for (const file of files) {
            const path = normalizeProjectPath(file.path);
            filesToWrite[path] = file.content;
            updateFiles[path] = file.content;
          }

          await sandbox.writeFiles(filesToWrite);
          network.state.data.files = updateFiles;
        },
      }),
      createTool({
        name: "read_files",
        description: "Read files from the sandbox",
        parameters: z.object({
          files: z.array(z.string()),
        }),
        handler: async ({ files }) => {
          const contents = [];

          for (const file of files) {
            assertBuilderPath(file);
            const content = await sandbox.readFile(file);
            contents.push({ content, path: file });
          }

          return JSON.stringify(contents);
        },
      }),
    ],
    lifecycle: {
      onResponse: async ({ network, result }) => {
        const lastAssistantMessageText = lastAssistantTextMessageContent(result);
        if (network && lastAssistantMessageText?.includes("<task_summary>")) {
          network.state.data.summary = lastAssistantMessageText;
        }

        return result;
      },
    },
  });

  const network = createNetwork<AgentState>({
    name: "coding-agent-network",
    agents: [codeAgent],
    maxIter: 15,
    defaultState: state,
    router: async ({ network }) => {
      if (network.state.data.summary) {
        return;
      }

      return codeAgent;
    },
  });

  return network.run(value, { state });
}

function getTextOutputContent(output: Awaited<ReturnType<ReturnType<typeof createAgent>["run"]>>["output"], fallback: string) {
  const firstOutput = output[0];
  if (!firstOutput || firstOutput.type !== "text") {
    return fallback;
  }

  if (typeof firstOutput.content === "string") {
    return firstOutput.content;
  }

  return firstOutput.content.map((part) => part.text).join("");
}

export async function captureResultFiles(
  sandbox: SandboxHandle,
  generatedFiles: Record<string, string>,
  logger: Logger,
): Promise<{ files: Record<string, string>; complete: boolean }> {
  try {
    const snapshot = await captureSnapshot(sandbox, { root: "/home/user" });

    if (snapshot.complete) {
      // The snapshot is the sandbox filesystem, so it is authoritative: files
      // the agent deleted stay deleted instead of being resurrected from the
      // in-memory record of what it wrote.
      return { files: snapshot.files, complete: true };
    }

    logger.warn("snapshot captured with skips", {
      skipped: snapshot.skipped.length,
      totalBytes: snapshot.totalBytes,
    });

    return {
      files: { ...generatedFiles, ...snapshot.files },
      complete: false,
    };
  } catch (error) {
    logger.warn("snapshot capture failed; using generated files", {
      error: error instanceof Error ? error.message : String(error),
    });

    return {
      files: generatedFiles,
      complete: false,
    };
  }
}

export async function runCodeAgentWorkflow(
  input: RunCodeAgentInput,
  deps: RunCodeAgentDeps = defaultDeps,
): Promise<RunCodeAgentResult> {
  const sandbox = await deps.sandboxPort.create(SANDBOX_TEMPLATE, {
    timeoutMs: SANDBOX_TIMEOUT_MS,
  });
  try {
    await sandbox.prepareManagedWorkspace();
    if (input.runId) {
      await createRunsRepository(prisma).attachSandbox(input.runId, sandbox.id);
    }
    return await generateInSandbox(input, deps, sandbox);
  } catch (error) {
    await deps.sandboxPort.kill(sandbox.id).catch((cleanupError) =>
      createLogger({ base: { projectId: input.projectId, runId: input.runId } })
        .warn("failed generation sandbox cleanup failed", {
          sandboxId: sandbox.id, error: String(cleanupError),
        }),
    );
    throw error;
  }
}

async function generateInSandbox(
  { projectId, value, fragmentId, runId }: RunCodeAgentInput,
  deps: RunCodeAgentDeps,
  sandbox: SandboxHandle,
): Promise<RunCodeAgentResult> {
  const startedAt = Date.now();
  const logger = createLogger({
    base: { projectId, runId: runId ?? null, fragmentId: fragmentId ?? null },
  });
  await sandbox.setTimeout(SANDBOX_TIMEOUT_MS);

  const sandboxExpiresAt = new Date(Date.now() + SANDBOX_TIMEOUT_MS).toISOString();

  await cleanupTemplateArtifacts(sandbox, logger);

  const baseFragment = fragmentId === null ? null : await resolveBaseFragment({
    db: deps.db,
    projectId,
    fragmentId,
  });

  if (fragmentId && !baseFragment) {
    throw new Error("The selected base fragment no longer exists");
  }

  const baseFiles = await restoreFragment(sandbox, baseFragment);
  // Deliberately creates a new version on legacy projects: never mutate the
  // selected stored snapshot or silently change its published deployment.
  await installStarter(sandbox);
  await startStarterPreview(sandbox);

  logger.info("sandbox prepared", {
    sandboxId: sandbox.id,
    baseFragmentId: baseFragment?.id ?? null,
    seededFiles: Object.keys(baseFiles).length,
  });

  let result: Awaited<ReturnType<typeof runCodeGenerationAttempt>> | null = null;

  if (shouldUseToolAgent()) {
    const attempts: Array<{ label: string; model: ReturnType<typeof gemini> | ReturnType<typeof perplexity> }> = [
      ...(process.env.PERPLEXITY_API_KEY
        ? PERPLEXITY_PRIMARY_MODELS.map((modelName) => ({
            label: `perplexity:${modelName}`,
            model: perplexity(modelName),
          }))
        : []),
      ...GEMINI_PRIMARY_MODELS.map((modelName) => ({
        label: `gemini:${modelName}`,
        model: gemini({ model: modelName }),
      })),
    ];

    for (const attempt of attempts) {
      try {
        result = await runCodeGenerationAttempt({
          baseFileCount: Object.keys(baseFiles).length,
          db: deps.db,
          model: attempt.model,
          projectId,
          sandbox,
          value,
        });
        logger.info("tool agent served the run", { provider: attempt.label });
        break;
      } catch (error) {
        if (error instanceof GenerationPolicyError) throw error;
        logger.warn("tool agent attempt failed", {
          provider: attempt.label,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  const sandboxUrl = sandbox.getUrl(3000);

  let generated: {
    files: Record<string, string>;
    response: string;
    summary: string;
    title: string;
  };

  if (!result) {
    generated = await generateFilesWithoutTools({
      db: deps.db,
      projectId,
      sandbox,
      value,
      existingFiles: baseFiles,
    });
  } else {
    const summary = result.state.data.summary;
    const files = result.state.data.files || {};

    if (!summary || Object.keys(files).length === 0) {
      generated = await generateFilesWithoutTools({
        db: deps.db,
        projectId,
        sandbox,
        value,
        existingFiles: baseFiles,
      });
    } else {
      const [fragmentTitleResult, responseResult] = await Promise.all([
        runAgentWithFallback({
          input: summary,
          perplexityModels: PERPLEXITY_FAST_MODELS,
          geminiModels: GEMINI_FAST_MODELS,
          buildAgent: (model) => createAgent({
            name: "fragment-title-generator",
            description: "A Fragment Title Generator Agent",
            system: FRAGMENT_TITLE_PROMPT,
            model,
          }),
        }),
        runAgentWithFallback({
          input: summary,
          perplexityModels: PERPLEXITY_FAST_MODELS,
          geminiModels: GEMINI_FAST_MODELS,
          buildAgent: (model) => createAgent({
            name: "response-generator",
            description: "A Response Generator Agent",
            system: RESPONSE_PROMPT,
            model,
          }),
        }),
      ]);

      generated = {
        files,
        response: getTextOutputContent(responseResult.output, "Here you go").trim(),
        summary,
        title: getTextOutputContent(fragmentTitleResult.output, "Fragment").trim(),
      };
    }
  }

  const checked = await sandbox.run(
    "cd /home/user && node node_modules/typescript/bin/tsc --noEmit",
    {timeoutMs:90000},
  );
  if (checked.exitCode !== 0) throw new Error("The generated website did not pass typechecking. Please retry with a more specific request.");
  // TypeScript does not compile CSS or render the page. Request the actual
  // app before returning a RESULT so broken theme edits cannot replace the
  // last working version or display an unverified success response.
  if (!await checkPreviewHealth(sandbox)) {
    throw new Error("The generated website preview did not load successfully. Your previous version and published website are unchanged.");
  }
  const captured = await captureResultFiles(sandbox, generated.files, logger);

  logger.info("generation finished", {
    durationMs: Date.now() - startedAt,
    fileCount: Object.keys(captured.files).length,
    snapshotComplete: captured.complete,
  });

  return {
    files: captured.files,
    response: generated.response.trim(),
    sandboxUrl,
    sandboxId: sandbox.id,
    sandboxExpiresAt,
    snapshotComplete: captured.complete,
    summary: generated.summary.trim(),
    title: generated.title.trim(),
  };
}
