import { AssistantConfig, DoctorCheck } from "./types";
import { commandVersion, runCommand } from "./utils/shell";

export class DoctorService {
  async check(root: string, config: AssistantConfig, codexCommand = "codex"): Promise<DoctorCheck[]> {
    const checks: DoctorCheck[] = [
      {
        name: "Node.js",
        required: true,
        available: Number(process.versions.node.split(".")[0]) >= 20,
        version: process.version,
        message: Number(process.versions.node.split(".")[0]) >= 20 ? "Ready." : "Node.js 20 or newer is required.",
      },
    ];

    checks.push(await toolCheck("Git", "git", true, root));
    checks.push(await toolCheck("Codex CLI", codexCommand, true, root));
    checks.push(await codexLoginCheck(root, codexCommand));
    checks.push(await toolCheck("Rojo", "rojo", config.validation.rojoBuild === "required", root));
    checks.push(await toolCheck("Selene", "selene", config.validation.selene === "required", root));
    checks.push(await toolCheck("StyLua", "stylua", config.validation.stylua === "required", root));
    checks.push(await toolCheck("Wally", "wally", false, root));
    return checks;
  }
}

async function toolCheck(name: string, command: string, required: boolean, root: string): Promise<DoctorCheck> {
  const result = await commandVersion(command, ["--version"], root);
  const available = result?.exitCode === 0;
  const detail = firstOutputLine(result?.stderr) ?? firstOutputLine(result?.stdout);
  return {
    name,
    required,
    available,
    version: available ? `${result?.stdout ?? ""}${result?.stderr ?? ""}`.trim().split(/\r?\n/)[0] : undefined,
    message: available
      ? "Ready."
      : result
        ? `${name} was found but could not run in this project${detail ? `: ${detail}` : "."}`
        : `${name} is not installed or not available on PATH.`,
  };
}

async function codexLoginCheck(root: string, codexCommand: string): Promise<DoctorCheck> {
  try {
    const result = await runCommand(codexCommand, ["login", "status"], { cwd: root });
    return {
      name: "Codex login",
      required: true,
      available: result.exitCode === 0,
      message: result.exitCode === 0 ? "Codex CLI is logged in." : "Run `codex login` before using the assistant.",
    };
  } catch {
    return {
      name: "Codex login",
      required: true,
      available: false,
      message: "Codex CLI is unavailable. Use --codex-command when it is installed outside PATH.",
    };
  }
}

function firstOutputLine(output: string | undefined): string | undefined {
  return output
    ?.split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
}
