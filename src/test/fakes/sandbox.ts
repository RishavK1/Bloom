import { SandboxNotFoundError } from "@/lib/ports/sandbox";
import type {
  SandboxCommandResult,
  SandboxCreateOptions,
  SandboxFileEntry,
  SandboxHandle,
  SandboxPort,
} from "@/lib/ports/sandbox";

interface FakeSandboxState {
  id: string;
  files: Map<string, string>;
  running: boolean;
  paused: boolean;
  timeoutMs: number;
}

export interface FakeSandboxOptions {
  /** Scripted command output keyed by exact command string. */
  commands?: Record<string, SandboxCommandResult>;
  /** Default result for commands that are not scripted. */
  defaultCommandResult?: SandboxCommandResult;
  /** Override the generated sandbox id. */
  id?: string;
}

export interface FakeSandboxPort extends SandboxPort {
  readonly sandboxes: Map<string, FakeSandboxState>;
  readonly created: string[];
  readonly killed: string[];
  readonly pausedIds: string[];
  filesOf(id: string): Record<string, string>;
}

const DEFAULT_COMMAND_RESULT: SandboxCommandResult = {
  stdout: "",
  stderr: "",
  exitCode: 0,
};

const SANDBOX_ROOT = "/home/user";

function normalizePath(path: string): string {
  if (path === SANDBOX_ROOT || path.startsWith(`${SANDBOX_ROOT}/`)) {
    return path;
  }

  if (path.startsWith("/")) {
    return `${SANDBOX_ROOT}${path}`;
  }

  return `${SANDBOX_ROOT}/${path}`;
}

function directoriesOf(paths: string[]): string[] {
  const directories = new Set<string>();

  for (const path of paths) {
    const segments = path.split("/").filter(Boolean);
    for (let index = 1; index < segments.length; index += 1) {
      directories.add(`/${segments.slice(0, index).join("/")}`);
    }
  }

  return [...directories].sort();
}

/**
 * In-memory implementation of SandboxPort. It mimics the parts of E2B the
 * generation workflow depends on, including kill/pause/connect semantics, so
 * workflow tests never touch the network.
 */
export function createFakeSandboxPort(
  options: FakeSandboxOptions = {},
): FakeSandboxPort {
  const sandboxes = new Map<string, FakeSandboxState>();
  const created: string[] = [];
  const killed: string[] = [];
  const pausedIds: string[] = [];
  let counter = 0;

  function getState(id: string): FakeSandboxState {
    const state = sandboxes.get(id);
    if (!state) {
      throw new SandboxNotFoundError(id);
    }
    if (!state.running) {
      throw new SandboxNotFoundError(id);
    }
    return state;
  }

  function makeHandle(state: FakeSandboxState): SandboxHandle {
    return {
      id: state.id,
      async prepareManagedWorkspace() {},
      getUrl(port: number) {
        return `https://${state.id}-${port}.fake.e2b.test`;
      },
      async writeFiles(files) {
        for (const [path, content] of Object.entries(files)) {
          state.files.set(normalizePath(path), content);
        }
      },
      async readFile(path) {
        const content = state.files.get(normalizePath(path));
        if (content === undefined) {
          throw new Error(`File not found: ${path}`);
        }
        return content;
      },
      async removeFiles(paths) {
        for (const path of paths) state.files.delete(normalizePath(path));
      },
      async listFiles(root, listOptions = {}) {
        const normalizedRoot = normalizePath(root);
        const prefix = normalizedRoot.endsWith("/")
          ? normalizedRoot
          : `${normalizedRoot}/`;
        const excluded = new Set(listOptions.excludeDirectories ?? []);
        const isExcluded = (path: string) =>
          path
            .split("/")
            .filter(Boolean)
            .some((segment) => excluded.has(segment));

        const fileEntries: SandboxFileEntry[] = [...state.files.keys()]
          .filter((path) => path.startsWith(prefix) && !isExcluded(path))
          .map((path) => ({ path, type: "file", size: state.files.get(path)!.length }));
        const dirEntries: SandboxFileEntry[] = directoriesOf(
          fileEntries.map((entry) => entry.path),
        )
          .filter((path) => path.startsWith(prefix))
          .map((path) => ({ path, type: "dir" }));

        return [...dirEntries, ...fileEntries].sort((a, b) =>
          a.path.localeCompare(b.path),
        );
      },
      async run(command, runOptions = {}) {
        const result =
          options.commands?.[command] ??
          options.defaultCommandResult ??
          DEFAULT_COMMAND_RESULT;

        if (result.stdout) {
          runOptions.onStdout?.(result.stdout);
        }
        if (result.stderr) {
          runOptions.onStderr?.(result.stderr);
        }

        return result;
      },
      async isRunning() {
        return state.running;
      },
      async setTimeout(timeoutMs) {
        state.timeoutMs = timeoutMs;
      },
    };
  }

  return {
    sandboxes,
    created,
    killed,
    pausedIds,

    async create(_template: string, createOptions: SandboxCreateOptions = {}) {
      counter += 1;
      const id = options.id ?? `fake-sandbox-${counter}`;
      const state: FakeSandboxState = {
        id,
        files: new Map(),
        running: true,
        paused: false,
        timeoutMs: createOptions.timeoutMs ?? 0,
      };
      sandboxes.set(id, state);
      created.push(id);
      return makeHandle(state);
    },

    async connect(sandboxId, connectOptions = {}) {
      const state = getState(sandboxId);
      state.paused = false;
      if (connectOptions.timeoutMs !== undefined) {
        state.timeoutMs = connectOptions.timeoutMs;
      }
      return makeHandle(state);
    },

    async kill(sandboxId) {
      const state = sandboxes.get(sandboxId);
      if (!state) {
        throw new Error(`Sandbox ${sandboxId} does not exist`);
      }
      state.running = false;
      state.paused = false;
      killed.push(sandboxId);
    },

    async pause(sandboxId) {
      const state = getState(sandboxId);
      state.paused = true;
      pausedIds.push(sandboxId);
    },

    filesOf(id) {
      const state = sandboxes.get(id);
      if (!state) {
        throw new Error(`Sandbox ${id} does not exist`);
      }
      return Object.fromEntries(state.files);
    },
  };
}
