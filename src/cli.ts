import { promises as fs } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { Command } from "commander";
import { CodexRunner } from "./codexRunner";
import { DiffService } from "./diffService";
import { GitService, safeAbsolutePath } from "./gitService";
import { ProjectScanner } from "./projectScanner";
import { PromptBuilder } from "./promptBuilder";
import { SafetyChecker } from "./safetyChecker";
import { AssistantTask, RojoProjectInfo, SafetyReport } from "./types";
import { logger } from "./utils/logger";

interface GlobalOptions {
  dryRun?: boolean;
  codexCommand?: string;
}

export async function runCli(argv: string[]): Promise<void> {
  const program = new Command();

  program
    .name("roblox-codex-assistant")
    .description("Local-first Codex CLI assistance for Rojo-based Roblox projects.")
    .version("0.1.0")
    .option("--dry-run", "print the generated Codex prompt without invoking Codex")
    .option("--codex-command <command>", "override the Codex executable");

  program
    .command("scan")
    .description("scan the current Rojo project")
    .action(async () => {
      await scanCommand(process.cwd());
    });

  program
    .command("generate")
    .description("generate a Roblox feature with Codex")
    .argument("<request>", "feature request")
    .action(async (request: string) => {
      await editCommand("generate", request, process.cwd(), program.opts<GlobalOptions>());
    });

  program
    .command("fix")
    .description("debug and fix a Roblox project problem")
    .argument("<request>", "bug report or error message")
    .action(async (request: string) => {
      await editCommand("fix", request, process.cwd(), program.opts<GlobalOptions>());
    });

  program
    .command("explain")
    .description("explain a Luau file without modifying the project")
    .argument("<file>", "file to explain")
    .action(async (file: string) => {
      await explainCommand(file, process.cwd(), program.opts<GlobalOptions>());
    });

  program.showHelpAfterError();
  await program.parseAsync(argv);
}

async function scanCommand(root: string): Promise<void> {
  const project = await new ProjectScanner().scan(root);
  printProjectStatus(project);

  logger.heading("Detected source files");
  if (project.files.length === 0) {
    logger.dim("(none)");
  } else {
    for (const file of project.files) {
      console.log(`- ${file.path} (${file.size} bytes)`);
    }
  }
}

async function editCommand(
  task: Extract<AssistantTask, "generate" | "fix">,
  request: string,
  root: string,
  options: GlobalOptions,
): Promise<void> {
  const scanner = new ProjectScanner();
  const project = await scanner.scan(root);
  ensureRojoProject(project);
  printProjectStatus(project);

  const prompt = new PromptBuilder().buildEditPrompt(task, request, project);
  const runner = createRunner(options);
  if (options.dryRun) {
    await runner.run(prompt, { cwd: root, dryRun: true, readOnly: false });
    return;
  }

  const git = new GitService();
  const snapshot = await git.captureSnapshot(root);
  for (const warning of snapshot.warnings) {
    logger.warn(warning);
  }
  if (!snapshot.isGitRepository) {
    logger.warn("This is not a Git repository. Run `git init` for stronger rollback support.");
  } else if (snapshot.beforeGitStatus) {
    logger.warn("The Git worktree already has changes. A private snapshot will preserve them during rollback.");
  }

  try {
    const result = await runner.run(prompt, { cwd: root, dryRun: false, readOnly: false });
    if (result.exitCode !== 0) {
      logger.warn(`Codex exited with code ${result.exitCode}. Any resulting changes still require review.`);
    }

    const changes = await git.detectChanges(snapshot);
    if (changes.files.length === 0) {
      logger.info("Codex made no project file changes.");
      return;
    }

    printChangedFiles(changes.files);
    const diff = await new DiffService().createDiff(snapshot, changes);
    logger.heading("Proposed diff");
    console.log(diff);

    const safety = new SafetyChecker().check(diff, changes);
    printSafetyReport(safety);

    if (safety.blocked) {
      logger.error("Safety checks blocked these changes. Reverting automatically.");
      const reverted = await git.revertChanges(snapshot, changes);
      printRevertResult(reverted.method, reverted.warnings);
      return;
    }

    const accepted = await confirmAcceptance();
    if (!accepted) {
      const reverted = await git.revertChanges(snapshot, changes);
      printRevertResult(reverted.method, reverted.warnings);
      return;
    }

    logger.success(`Accepted ${changes.files.length} changed file${changes.files.length === 1 ? "" : "s"}.`);
  } finally {
    await git.cleanupSnapshot(snapshot);
  }
}

async function explainCommand(file: string, root: string, options: GlobalOptions): Promise<void> {
  const project = await new ProjectScanner().scan(root);
  ensureRojoProject(project);
  const absolutePath = safeAbsolutePath(root, file);
  const extension = path.extname(absolutePath).toLowerCase();
  if (extension !== ".lua" && extension !== ".luau") {
    throw new Error("The explain command accepts only .lua and .luau files.");
  }

  const stat = await fs.stat(absolutePath);
  if (stat.size > 200_000) {
    throw new Error("The selected file is too large to explain safely (maximum 200 KB).");
  }

  const content = await fs.readFile(absolutePath, "utf8");
  const relative = path.relative(root, absolutePath).split(path.sep).join("/");
  const prompt = new PromptBuilder().buildExplainPrompt(relative, content, project);
  const result = await createRunner(options).run(prompt, {
    cwd: root,
    dryRun: Boolean(options.dryRun),
    readOnly: true,
  });
  if (result.exitCode !== 0) {
    throw new Error(`Codex exited with code ${result.exitCode}.`);
  }
}

function createRunner(options: GlobalOptions): CodexRunner {
  return new CodexRunner({ command: options.codexCommand });
}

function ensureRojoProject(project: RojoProjectInfo): void {
  if (!project.isRojoProject) {
    throw new Error("No valid default.project.json was found. Run this command from a Rojo project root.");
  }
}

function printProjectStatus(project: RojoProjectInfo): void {
  logger.heading("Project scan");
  if (project.isRojoProject) {
    logger.success("Detected default.project.json.");
  } else {
    logger.warn("Current directory does not look like a Rojo project.");
  }
  for (const warning of project.warnings) {
    logger.warn(warning);
  }

  logger.heading("Important Roblox folders");
  for (const folder of project.importantFolders) {
    console.log(`- ${folder.name}: ${folder.detected ? "detected" : "not detected"}`);
  }
}

function printChangedFiles(files: Array<{ path: string; status: string }>): void {
  logger.heading("Changed files");
  for (const file of files) {
    console.log(`- ${file.status.padEnd(8)} ${file.path}`);
  }
}

function printSafetyReport(report: SafetyReport): void {
  logger.heading("Safety check");
  if (report.findings.length === 0) {
    logger.success("No suspicious patterns detected.");
    return;
  }

  for (const finding of report.findings) {
    const location = finding.file ? ` (${finding.file})` : "";
    if (finding.severity === "block") {
      logger.error(`[BLOCK] ${finding.message}${location}`);
    } else {
      logger.warn(`${finding.message}${location}`);
    }
  }
}

function printRevertResult(method: "git" | "snapshot", warnings: string[]): void {
  logger.success(`Reverted changes using ${method === "git" ? "Git" : "the pre-run snapshot"}.`);
  for (const warning of warnings) {
    logger.warn(warning);
  }
}

async function confirmAcceptance(): Promise<boolean> {
  if (!input.isTTY || !output.isTTY) {
    logger.warn("No interactive terminal detected; reverting by default.");
    return false;
  }

  const readline = createInterface({ input, output });
  try {
    const answer = await readline.question("\nAccept changes? [y/N] ");
    return answer.trim().toLowerCase() === "y" || answer.trim().toLowerCase() === "yes";
  } finally {
    readline.close();
  }
}
