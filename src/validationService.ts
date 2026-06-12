import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AssistantConfig,
  ValidationReport,
  ValidationRequirement,
  ValidationResult,
} from "./types";
import { runCommand, ShellResult } from "./utils/shell";

type CommandRunner = (command: string, args: string[], options: {
  cwd: string;
  signal?: AbortSignal;
}) => Promise<ShellResult>;

export class ValidationService {
  constructor(private readonly commandRunner: CommandRunner = runCommand) {}

  async validate(root: string, config: AssistantConfig, signal?: AbortSignal): Promise<ValidationReport> {
    const results: ValidationResult[] = [];
    const rojoOutput = path.join(os.tmpdir(), `roblox-codex-rojo-${randomUUID()}.rbxlx`);

    try {
      results.push(await this.runValidator(
        "rojoBuild",
        "rojo",
        ["build", path.join(root, "default.project.json"), "-o", rojoOutput],
        root,
        config.validation.rojoBuild,
        signal,
      ));
      results.push(await this.runValidator(
        "selene",
        "selene",
        config.sourceDirectories,
        root,
        config.validation.selene,
        signal,
      ));
      results.push(await this.runValidator(
        "stylua",
        "stylua",
        ["--check", ...config.sourceDirectories],
        root,
        config.validation.stylua,
        signal,
      ));
    } finally {
      await fs.rm(rojoOutput, { force: true }).catch(() => undefined);
    }

    return {
      results,
      blocked: results.some((result) => result.required && result.status === "failed"),
    };
  }

  private async runValidator(
    name: ValidationResult["name"],
    command: string,
    args: string[],
    root: string,
    requirement: ValidationRequirement,
    signal?: AbortSignal,
  ): Promise<ValidationResult> {
    const required = requirement === "required";
    if (requirement === "disabled") {
      return { name, status: "skipped", required, message: "Disabled in project configuration." };
    }

    try {
      const result = await this.commandRunner(command, args, { cwd: root, signal });
      const output = compactOutput(result.stdout, result.stderr);
      if (result.cancelled) {
        return { name, status: required ? "failed" : "warning", required, message: "Cancelled.", output };
      }
      if (result.exitCode === 0) {
        return { name, status: "passed", required, message: "Passed.", output };
      }
      return {
        name,
        status: required ? "failed" : "warning",
        required,
        message: `${displayName(name)} exited with code ${result.exitCode}.`,
        output,
      };
    } catch {
      return {
        name,
        status: required ? "failed" : "warning",
        required,
        message: `${displayName(name)} is not installed or not available on PATH.`,
      };
    }
  }
}

function displayName(name: ValidationResult["name"]): string {
  return name === "rojoBuild" ? "Rojo build" : name === "stylua" ? "StyLua" : "Selene";
}

function compactOutput(stdout: string, stderr: string): string | undefined {
  const output = `${stdout}\n${stderr}`.trim();
  if (!output) {
    return undefined;
  }
  return output.length > 4_000 ? `${output.slice(0, 4_000)}\n... truncated` : output;
}
