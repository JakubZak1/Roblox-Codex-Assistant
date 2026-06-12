import { CodexRunnerOptions, CodexRunOptions, CodexRunResult } from "./types";
import { logger } from "./utils/logger";
import { runCommand } from "./utils/shell";

export class CodexRunner {
  private readonly command: string;
  private readonly baseArgs: string[];

  constructor(options: CodexRunnerOptions = {}) {
    this.command = options.command ?? process.env.ROBLOX_CODEX_COMMAND ?? "codex";
    this.baseArgs = options.baseArgs ?? readArgsFromEnvironment() ?? ["exec"];
  }

  async run(prompt: string, options: CodexRunOptions): Promise<CodexRunResult> {
    if (options.dryRun) {
      logger.heading("Dry-run Codex prompt");
      console.log(prompt);
      return { exitCode: 0, invoked: false, cancelled: false, stdout: prompt, stderr: "" };
    }

    const sandbox = options.readOnly ? "read-only" : "workspace-write";
    const args = [
      ...this.baseArgs,
      "--sandbox",
      sandbox,
      "--skip-git-repo-check",
      "-",
    ];

    logger.info(`Running ${this.command} with the ${sandbox} sandbox...`);
    const result = await runCommand(this.command, args, {
      cwd: options.cwd,
      input: prompt,
      signal: options.signal,
      streamOutput: options.streamOutput,
    });
    return { ...result, invoked: true };
  }
}

function readArgsFromEnvironment(): string[] | undefined {
  const raw = process.env.ROBLOX_CODEX_ARGS_JSON;
  if (!raw) {
    return undefined;
  }

  try {
    const value: unknown = JSON.parse(raw);
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
      return value;
    }
  } catch {
    // The CLI reports a clear fallback below instead of failing at startup.
  }

  logger.warn("ROBLOX_CODEX_ARGS_JSON is invalid; using the default [\"exec\"] arguments.");
  return undefined;
}
