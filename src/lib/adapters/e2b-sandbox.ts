import { FileType, NotFoundError, Sandbox } from "e2b";
import { SandboxNotFoundError } from "@/lib/ports/sandbox";

import type {
  SandboxCommandResult,
  SandboxFileEntry,
  SandboxHandle,
  SandboxListOptions,
  SandboxPort,
  SandboxRunOptions,
} from "@/lib/ports/sandbox";

const DEFAULT_TIMEOUT_MS = 60 * 60 * 1000;

class E2BSandboxHandle implements SandboxHandle {
  constructor(private readonly sandbox: Sandbox) {}

  get id() {
    return this.sandbox.sandboxId;
  }

  getUrl(port: number) {
    return `https://${this.sandbox.getHost(port)}`;
  }

  async writeFiles(files: Record<string, string>) {
    for (const [path, content] of Object.entries(files)) {
      await this.sandbox.files.write(path, content);
    }
  }

  readFile(path: string) {
    return this.sandbox.files.read(path);
  }

  async removeFiles(paths: readonly string[]) {
    for (const path of paths) await this.sandbox.files.remove(path);
  }

  async listFiles(
    root: string,
    options: SandboxListOptions = {},
  ): Promise<SandboxFileEntry[]> {
    const entries = await this.sandbox.files.list(root);
    const excluded = new Set(options.excludeDirectories ?? []);
    const result: SandboxFileEntry[] = [];

    for (const entry of entries) {
      const type = entry.type === FileType.DIR ? "dir" : "file";

      if (type === "dir") {
        const name = entry.path.split("/").filter(Boolean).pop();
        if (name && excluded.has(name)) {
          continue;
        }
      }

      result.push({ path: entry.path, type, size: entry.size });

      if (type === "dir") {
        result.push(...(await this.listFiles(entry.path, options)));
      }
    }

    return result;
  }

  async run(
    command: string,
    options: SandboxRunOptions = {},
  ): Promise<SandboxCommandResult> {
    const result = await this.sandbox.commands.run(command, {
      onStdout: options.onStdout,
      onStderr: options.onStderr,
    });

    return {
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
    };
  }

  isRunning() {
    return this.sandbox.isRunning();
  }

  async setTimeout(timeoutMs: number) {
    await this.sandbox.setTimeout(timeoutMs);
  }
}

/**
 * Production adapter for E2B. All generation code should depend on
 * `SandboxPort`, never on this module directly.
 */
export const e2bSandboxPort: SandboxPort = {
  async create(template, options = {}) {
    const sandbox = await Sandbox.create(template, {
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });

    return new E2BSandboxHandle(sandbox);
  },

  async connect(sandboxId, options = {}) {
    let sandbox: Sandbox;
    try {
      sandbox = await Sandbox.connect(sandboxId);
    } catch (error) {
      if (error instanceof NotFoundError) throw new SandboxNotFoundError(sandboxId);
      throw error;
    }

    if (options.timeoutMs) {
      await sandbox.setTimeout(options.timeoutMs);
    }

    return new E2BSandboxHandle(sandbox);
  },

  async kill(sandboxId) {
    try {
      await Sandbox.kill(sandboxId);
    } catch (error) {
      if (error instanceof NotFoundError) throw new SandboxNotFoundError(sandboxId);
      throw error;
    }
  },

  async pause(sandboxId) {
    await Sandbox.betaPause(sandboxId);
  },
};
