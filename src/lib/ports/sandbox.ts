/**
 * SandboxPort is the boundary between Bloom and any code-execution provider.
 *
 * Production uses the E2B adapter. Tests use an in-memory fake so the whole
 * generation workflow can run deterministically without network access.
 */
export interface SandboxFileEntry {
  path: string;
  type: "file" | "dir";
  size?: number;
}

export interface SandboxCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/** Provider-independent signal that a sandbox no longer exists. */
export class SandboxNotFoundError extends Error {
  constructor(id: string) {
    super(`Sandbox ${id} not found`);
    this.name = "SandboxNotFoundError";
  }
}

export interface SandboxRunOptions {
  timeoutMs?: number;
  onStdout?: (data: string) => void;
  onStderr?: (data: string) => void;
}

export interface SandboxListOptions {
  /** Directory names that must not be descended into (node_modules, .next, ...). */
  excludeDirectories?: readonly string[];
}

export interface SandboxHandle {
  readonly id: string;
  /** Fixed provider-owned repair of legacy template ownership, never an AI command. */
  prepareManagedWorkspace(): Promise<void>;
  getUrl(port: number): string;
  writeFiles(files: Record<string, string>): Promise<void>;
  removeFiles(paths: readonly string[]): Promise<void>;
  readFile(path: string): Promise<string>;
  listFiles(
    root: string,
    options?: SandboxListOptions,
  ): Promise<SandboxFileEntry[]>;
  run(
    command: string,
    options?: SandboxRunOptions,
  ): Promise<SandboxCommandResult>;
  isRunning(): Promise<boolean>;
  setTimeout(timeoutMs: number): Promise<void>;
}

export interface SandboxCreateOptions {
  timeoutMs?: number;
}

export interface SandboxPort {
  create(template: string, options?: SandboxCreateOptions): Promise<SandboxHandle>;
  connect(sandboxId: string, options?: SandboxCreateOptions): Promise<SandboxHandle>;
  kill(sandboxId: string): Promise<void>;
  pause(sandboxId: string): Promise<void>;
}
