import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { Command } from "commander";
import { CodexRunner } from "./codexRunner";
import { ConfigService } from "./configService";
import { DoctorService } from "./doctorService";
import { DiffService } from "./diffService";
import { GitService } from "./gitService";
import { OperationService } from "./operationService";
import { PluginService } from "./pluginService";
import { ProjectScanner } from "./projectScanner";
import { LocalServer } from "./server";
import {
  DoctorCheck,
  OperationRecord,
  SafetyReport,
  ValidationReport,
} from "./types";
import { logger } from "./utils/logger";

interface GlobalOptions {
  dryRun?: boolean;
  codexCommand?: string;
}

export async function runCli(argv: string[]): Promise<void> {
  const program = new Command();
  const configService = new ConfigService();
  let service: OperationService;

  program
    .name("roblox-codex-assistant")
    .description("Local-first Codex CLI assistance for Rojo-based Roblox projects.")
    .version("1.1.0-alpha.1")
    .option("--dry-run", "print the generated Codex prompt without invoking Codex")
    .option("--codex-command <command>", "override the Codex executable");

  program.hook("preAction", () => {
    service ??= new OperationService({
      codexRunner: new CodexRunner({ command: program.opts<GlobalOptions>().codexCommand }),
    });
  });

  program.command("scan").description("scan the current Rojo project").action(async () => {
    const config = await configService.load(process.cwd());
    const project = await new ProjectScanner().scan(process.cwd(), config);
    printProject(project.isRojoProject, project.warnings, project.importantFolders, project.files);
  });

  program.command("doctor").description("check Codex, Rojo, validators, and Wally").action(async () => {
    const config = await configService.load(process.cwd());
    printDoctor(await new DoctorService().check(
      process.cwd(),
      config,
      program.opts<GlobalOptions>().codexCommand ?? process.env.ROBLOX_CODEX_COMMAND,
    ));
  });

  program.command("init").description("create a project configuration file").action(async () => {
    const result = await configService.init(process.cwd());
    result.created
      ? logger.success(`Created ${result.path}.`)
      : logger.info(`${result.path} already exists; left it unchanged.`);
  });

  program.command("generate").description("generate a Roblox feature with Codex")
    .argument("<request>", "feature request")
    .action(async (request: string) => runInteractiveOperation(service, "generate", request, program.opts<GlobalOptions>()));

  program.command("fix").description("debug and fix a Roblox project problem")
    .argument("<request>", "bug report or error message")
    .action(async (request: string) => runInteractiveOperation(service, "fix", request, program.opts<GlobalOptions>()));

  program.command("plan").description("create a read-only implementation plan")
    .argument("<request>", "feature request")
    .action(async (request: string) => runReadOnlyOperation(service, "plan", request, undefined, program.opts<GlobalOptions>()));

  program.command("explain").description("explain a Luau file without modifying the project")
    .argument("<file>", "file to explain")
    .action(async (file: string) => runReadOnlyOperation(service, "explain", file, file, program.opts<GlobalOptions>()));

  program.command("explain-feature").description("explain an existing feature across related project files")
    .argument("<request>", "feature name or description")
    .action(async (request: string) =>
      runReadOnlyOperation(service, "explain_feature", request, undefined, program.opts<GlobalOptions>()));

  program.command("validate").description("run configured Roblox project validators").action(async () => {
    const report = await service.validate(process.cwd());
    printSafetyReport(report.safetyReport);
    printValidationReport(report.validationReport);
    if (report.safetyReport.blocked || report.validationReport.blocked) {
      process.exitCode = 1;
    }
  });

  program.command("status").description("show the active or most recent operation").action(async () => {
    const active = service.getActiveForProject(process.cwd());
    const record = active ?? (await service.history.list(process.cwd()))[0];
    record ? printOperationSummary(record) : logger.info("No operations found for this project.");
  });

  program.command("history").description("list recent local operations").action(async () => {
    const records = await service.history.list(process.cwd());
    logger.heading("Operation history");
    if (records.length === 0) {
      logger.dim("(empty)");
    }
    for (const record of records) {
      console.log(`${record.id}  ${record.status.padEnd(17)} ${record.task.padEnd(8)} ${record.startedAt}  ${oneLine(record.request)}`);
    }
  });

  program.command("show").description("show a stored operation")
    .argument("<operation-id>", "operation ID")
    .action(async (operationId: string) => {
      const record = await service.history.get(process.cwd(), operationId);
      if (!record) {
        throw new Error(`Operation not found: ${operationId}`);
      }
      printOperation(record, true);
    });

  program.command("revert").description("safely revert an accepted historical operation")
    .argument("<operation-id>", "operation ID")
    .action(async (operationId: string) => {
      const result = await service.history.revert(process.cwd(), operationId);
      logger.success(`Reverted operation ${operationId} from local history.`);
      for (const warning of result.warnings) {
        logger.warn(warning);
      }
    });

  program.command("serve").description("start the local-only Studio plugin backend")
    .option("-p, --port <port>", "localhost port", "32145")
    .action(async (options: { port: string }) => {
      const port = Number.parseInt(options.port, 10);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        throw new Error("Port must be an integer between 1024 and 65535.");
      }
      const server = new LocalServer({ root: process.cwd(), port, operationService: service });
      await server.start();
      logger.success(`Local assistant listening on http://127.0.0.1:${port}`);
      logger.info(`Studio pairing code: ${server.pairingCode}`);
      logger.info("Press Ctrl+C to stop.");
      await waitForInterrupt(async () => server.stop());
    });

  const dependencies = program.command("dependencies").description("inspect and configure curated Wally dependencies");
  dependencies.command("status").description("show Wally project dependency status").action(async () => {
    printDependencyStatus(await service.dependencies.status(process.cwd()));
  });
  dependencies.command("catalog").description("list packages approved by the assistant").action(() => {
    logger.heading("Curated Wally packages");
    for (const item of service.dependencies.catalog()) {
      console.log(`- ${item.alias}: ${item.package}@${item.version} - ${item.description}`);
    }
  });
  dependencies.command("init").description("safely configure Wally and the Rojo Packages mapping").action(async () => {
    await runDependencyInit(service);
  });

  const plugin = program.command("plugin").description("manage the local Roblox Studio plugin");
  const pluginService = new PluginService();
  plugin.command("status").description("show local plugin installation status").action(async () => {
    printPluginStatus(await pluginService.status());
  });
  plugin.command("install").description("build and install the local Studio plugin").action(async () => {
    printPluginStatus(await pluginService.install());
    logger.info("Start `roblox-codex-assistant serve` and `rojo serve`, then enable HTTP Requests in Studio.");
  });
  plugin.command("update").description("replace the managed local Studio plugin").action(async () => {
    printPluginStatus(await pluginService.install());
  });
  plugin.command("uninstall").description("remove only the plugin managed by this assistant").action(async () => {
    printPluginStatus(await pluginService.uninstall());
  });

  program.showHelpAfterError();
  await program.parseAsync(argv);
}

async function runInteractiveOperation(
  service: OperationService,
  task: "generate" | "fix",
  request: string,
  options: GlobalOptions,
): Promise<void> {
  const record = service.begin({
    root: process.cwd(),
    task,
    request,
    dryRun: Boolean(options.dryRun),
    streamOutput: !options.dryRun,
  });
  const removeInterrupt = installOperationInterrupt(service, record.id);
  try {
    let completed = await service.wait(record.id);
    if (completed.status === "awaiting_dependency_approval") {
      printOperation(completed, false);
      if (await confirmDependency(completed)) {
        await service.approveDependency(completed.id);
        completed = await service.wait(completed.id);
      } else {
        completed = await service.rejectDependency(completed.id);
      }
    }
    printOperation(completed, true);
    if (completed.status !== "awaiting_approval") {
      setFailureExitCode(completed);
      return;
    }
    if (await confirmAcceptance()) {
      await service.accept(completed.id);
      logger.success("Changes accepted.");
    } else {
      await service.revert(completed.id);
      logger.success("Changes reverted.");
    }
  } finally {
    removeInterrupt();
  }
}

async function runReadOnlyOperation(
  service: OperationService,
  task: "plan" | "explain" | "explain_feature",
  request: string,
  file: string | undefined,
  options: GlobalOptions,
): Promise<void> {
  const record = service.begin({
    root: process.cwd(),
    task,
    request,
    file,
    dryRun: Boolean(options.dryRun),
    streamOutput: !options.dryRun,
  });
  const removeInterrupt = installOperationInterrupt(service, record.id);
  try {
    const completed = await service.wait(record.id);
    printOperationSummary(completed);
    if (completed.error) {
      logger.error(completed.error);
    }
    setFailureExitCode(completed);
  } finally {
    removeInterrupt();
  }
}

function installOperationInterrupt(service: OperationService, operationId: string): () => void {
  const handler = (): void => {
    logger.warn("Cancelling operation and reverting pending changes...");
    void service.cancel(operationId).finally(() => {
      process.exitCode = 130;
    });
  };
  process.once("SIGINT", handler);
  return () => process.removeListener("SIGINT", handler);
}

function printOperation(record: OperationRecord, includeDiff: boolean): void {
  printOperationSummary(record);
  if (record.changedFiles.length > 0) {
    logger.heading("Changed files");
    for (const file of record.changedFiles) {
      console.log(`- ${file.status.padEnd(8)} ${file.path}`);
    }
  }
  if (includeDiff && record.diff) {
    logger.heading("Proposed diff");
    console.log(record.diff);
  }
  printSafetyReport(record.safetyReport);
  printValidationReport(record.validationReport);
  if (record.error) {
    logger.error(record.error);
  }
}

function printOperationSummary(record: OperationRecord): void {
  logger.heading("Operation");
  console.log(`ID:      ${record.id}`);
  console.log(`Task:    ${record.task}`);
  console.log(`Status:  ${record.status}`);
  console.log(`Started: ${record.startedAt}`);
  console.log(`Request: ${oneLine(record.request)}`);
  if (record.phaseMessage) {
    console.log(`Phase:   ${record.phaseMessage}`);
  }
  if (record.contextStats) {
    console.log(
      `Context: ${record.contextStats.selectedFileCount} files, ${record.contextStats.totalCharacters} chars, `
      + `${record.contextStats.cacheHits} cache hits, ${record.contextStats.cacheMisses} refreshed`,
    );
  }
  if (record.relatedFiles?.length) {
    logger.heading("Related files");
    for (const file of record.relatedFiles.slice(0, 20)) {
      console.log(`- ${file.path} (${file.reason})`);
    }
  }
  if (record.dependencyProposal) {
    logger.heading("Dependency proposal");
    console.log(`${record.dependencyProposal.alias}: ${record.dependencyProposal.package}@${record.dependencyProposal.version}`);
    console.log(record.dependencyProposal.reason);
    console.log(`Status: ${record.dependencyProposal.status}`);
  }
}

function printSafetyReport(report: SafetyReport): void {
  logger.heading("Safety check");
  if (report.findings.length === 0) {
    logger.success("No suspicious patterns detected.");
  }
  for (const finding of report.findings) {
    const message = `${finding.message}${finding.file ? ` (${finding.file})` : ""}`;
    finding.severity === "block" ? logger.error(`[BLOCK] ${message}`) : logger.warn(message);
  }
}

function printValidationReport(report: ValidationReport): void {
  logger.heading("Validation");
  if (report.results.length === 0) {
    logger.dim("(not run)");
  }
  for (const result of report.results) {
    const message = `${result.name}: ${result.message}`;
    if (result.status === "passed") {
      logger.success(message);
    } else if (result.status === "failed") {
      logger.error(message);
    } else {
      logger.warn(message);
    }
    if (result.output) {
      logger.dim(result.output);
    }
  }
}

function printDoctor(checks: DoctorCheck[]): void {
  logger.heading("Environment doctor");
  for (const check of checks) {
    const details = check.version ? ` (${check.version})` : "";
    if (check.available) {
      logger.success(`${check.name}${details}: ${check.message}`);
    } else if (check.required) {
      logger.error(`${check.name}: ${check.message}`);
    } else {
      logger.warn(`${check.name}: ${check.message}`);
    }
  }
  if (checks.some((check) => check.required && !check.available)) {
    process.exitCode = 1;
  }
}

function printProject(
  isRojoProject: boolean,
  warnings: string[],
  folders: Array<{ name: string; detected: boolean }>,
  files: Array<{ path: string; size: number }>,
): void {
  logger.heading("Project scan");
  isRojoProject ? logger.success("Detected default.project.json.") : logger.warn("Not a valid Rojo project.");
  for (const warning of warnings) {
    logger.warn(warning);
  }
  logger.heading("Important Roblox folders");
  for (const folder of folders) {
    console.log(`- ${folder.name}: ${folder.detected ? "detected" : "not detected"}`);
  }
  logger.heading("Detected source files");
  for (const file of files) {
    console.log(`- ${file.path} (${file.size} bytes)`);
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
    return ["y", "yes"].includes(answer.trim().toLowerCase());
  } finally {
    readline.close();
  }
}

async function confirmDependency(record: OperationRecord): Promise<boolean> {
  if (!input.isTTY || !output.isTTY) {
    logger.warn("No interactive terminal detected; rejecting the dependency proposal by default.");
    return false;
  }
  const proposal = record.dependencyProposal;
  if (!proposal) {
    return false;
  }
  const readline = createInterface({ input, output });
  try {
    const answer = await readline.question(
      `\nInstall curated package ${proposal.package}@${proposal.version} before editing? [y/N] `,
    );
    return ["y", "yes"].includes(answer.trim().toLowerCase());
  } finally {
    readline.close();
  }
}

async function runDependencyInit(service: OperationService): Promise<void> {
  const root = process.cwd();
  const git = new GitService();
  const snapshot = await git.captureSnapshot(root);
  try {
    await service.dependencies.initialize(root);
    const changes = await git.detectChanges(snapshot);
    if (changes.files.length === 0) {
      logger.info("Wally and the Rojo Packages mapping are already configured.");
      return;
    }
    logger.heading("Managed dependency setup changes");
    console.log(await new DiffService().createDiff(snapshot, changes));
    if (await confirmAcceptance()) {
      logger.success("Wally project setup accepted.");
    } else {
      await git.revertChanges(snapshot, changes);
      logger.success("Wally project setup reverted.");
    }
  } finally {
    await git.cleanupSnapshot(snapshot);
  }
}

function printDependencyStatus(status: Awaited<ReturnType<OperationService["dependencies"]["status"]>>): void {
  logger.heading("Wally dependency status");
  console.log(`Wally available:       ${status.wallyAvailable ? "yes" : "no"}`);
  console.log(`wally.toml:            ${status.manifestExists ? "detected" : "missing"}`);
  console.log(`wally.lock:            ${status.lockfileExists ? "detected" : "missing"}`);
  console.log(`Rojo Packages mapping: ${status.packagesMappingExists ? "detected" : "missing"}`);
  console.log(`Installed packages:    ${status.installedPackages.length ? status.installedPackages.join(", ") : "(none)"}`);
}

function printPluginStatus(status: { installed: boolean; path: string }): void {
  logger.heading("Studio plugin");
  status.installed ? logger.success(`Installed: ${status.path}`) : logger.warn(`Not installed: ${status.path}`);
}

async function waitForInterrupt(cleanup: () => Promise<void>): Promise<void> {
  await new Promise<void>((resolve) => {
    process.once("SIGINT", () => {
      void cleanup().finally(resolve);
    });
  });
}

function setFailureExitCode(record: OperationRecord): void {
  if (record.status === "failed" || record.status === "blocked" || record.status === "cancelled") {
    process.exitCode = 1;
  }
}

function oneLine(value: string): string {
  const compact = value.replace(/\s+/g, " ").trim();
  return compact.length > 80 ? `${compact.slice(0, 77)}...` : compact;
}
