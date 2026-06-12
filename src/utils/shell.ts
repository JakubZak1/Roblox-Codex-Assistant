import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, extname, isAbsolute, join } from "node:path";

export interface ShellResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  cancelled: boolean;
}

export interface ShellOptions {
  cwd: string;
  input?: string;
  signal?: AbortSignal;
  streamOutput?: boolean;
}

export async function runCommand(
  command: string,
  args: string[],
  options: ShellOptions,
): Promise<ShellResult> {
  return new Promise((resolve, reject) => {
    const resolved = resolveCommand(command, args);
    const child = spawn(resolved.command, resolved.args, {
      cwd: options.cwd,
      env: process.env,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      windowsVerbatimArguments: resolved.windowsVerbatimArguments,
    });

    let stdout = "";
    let stderr = "";
    let cancelled = false;

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      if (options.streamOutput) {
        process.stdout.write(chunk);
      }
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
      if (options.streamOutput) {
        process.stderr.write(chunk);
      }
    });
    child.on("error", reject);
    child.on("close", (code) => {
      options.signal?.removeEventListener("abort", abort);
      resolve({ exitCode: code ?? 1, stdout, stderr, cancelled });
    });

    const abort = (): void => {
      cancelled = true;
      child.kill();
    };
    if (options.signal?.aborted) {
      abort();
    } else {
      options.signal?.addEventListener("abort", abort, { once: true });
    }

    child.stdin.end(options.input);
  });
}

export async function commandVersion(
  command: string,
  args: string[] = ["--version"],
  cwd = process.cwd(),
): Promise<ShellResult | undefined> {
  try {
    return await runCommand(command, args, { cwd });
  } catch {
    return undefined;
  }
}

interface ResolvedCommand {
  command: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
}

function resolveCommand(command: string, args: string[]): ResolvedCommand {
  if (process.platform !== "win32") {
    return { command, args };
  }

  const executable = findWindowsExecutable(command);
  if (!executable || ![".cmd", ".bat"].includes(extname(executable).toLowerCase())) {
    return { command: executable ?? command, args };
  }

  const commandLine = [executable, ...args].map(quoteCmdArgument).join(" ");
  return {
    command: process.env.ComSpec ?? "cmd.exe",
    args: ["/d", "/s", "/c", `call ${commandLine}`],
    windowsVerbatimArguments: true,
  };
}

function findWindowsExecutable(command: string): string | undefined {
  const cleanCommand = command.replace(/^"(.*)"$/, "$1");
  const extensions = (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
    .split(";")
    .filter(Boolean)
    .map((extension) => extension.toLowerCase());
  const hasPath = isAbsolute(cleanCommand) || cleanCommand.includes("\\") || cleanCommand.includes("/");
  const directories = hasPath
    ? [""]
    : (process.env.PATH ?? "").split(delimiter).map((entry) => entry.replace(/^"(.*)"$/, "$1"));
  const suffixes = extname(cleanCommand) ? [""] : extensions;

  for (const directory of directories) {
    for (const suffix of suffixes) {
      const candidate = directory ? join(directory, `${cleanCommand}${suffix}`) : `${cleanCommand}${suffix}`;
      if (existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return undefined;
}

function quoteCmdArgument(value: string): string {
  return `"${value.replace(/(\\*)"/g, "$1$1\\\"").replace(/(\\+)$/g, "$1$1")}"`;
}
