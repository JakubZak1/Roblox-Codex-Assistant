import { promises as fs } from "node:fs";
import path from "node:path";
import { CodexRunner } from "./codexRunner";
import { ConfigService } from "./configService";
import { DependencyService } from "./dependencyService";
import { DiffService } from "./diffService";
import { GitService, safeAbsolutePath } from "./gitService";
import { HistoryService } from "./historyService";
import { ProjectIndexService } from "./projectIndexService";
import { ProjectScanner } from "./projectScanner";
import { PromptBuilder } from "./promptBuilder";
import { SafetyChecker } from "./safetyChecker";
import {
  AssistantConfig,
  ChangeSet,
  OperationRecord,
  ProjectSnapshot,
  ProjectValidationReport,
  RojoProjectInfo,
  SafetyReport,
  StartOperationOptions,
  ValidationReport,
} from "./types";
import { ValidationService } from "./validationService";

interface ActiveOperation {
  record: OperationRecord;
  controller: AbortController;
  completion: Promise<OperationRecord>;
  options: StartOperationOptions;
  snapshot?: ProjectSnapshot;
  changes?: ChangeSet;
  config?: AssistantConfig;
  releaseLock?: () => Promise<void>;
  cancelRequested: boolean;
  packagesExistedBeforeDependency?: boolean;
}

export interface OperationServiceDependencies {
  codexRunner?: Pick<CodexRunner, "run">;
  configService?: ConfigService;
  dependencyService?: DependencyService;
  diffService?: DiffService;
  gitService?: GitService;
  historyService?: HistoryService;
  projectIndexService?: ProjectIndexService;
  projectScanner?: ProjectScanner;
  promptBuilder?: PromptBuilder;
  safetyChecker?: SafetyChecker;
  validationService?: Pick<ValidationService, "validate">;
}

export class OperationService {
  readonly history: HistoryService;
  readonly dependencies: DependencyService;
  private readonly codex: Pick<CodexRunner, "run">;
  private readonly config: ConfigService;
  private readonly diff: DiffService;
  private readonly git: GitService;
  private readonly index: ProjectIndexService;
  private readonly scanner: ProjectScanner;
  private readonly prompts: PromptBuilder;
  private readonly safety: SafetyChecker;
  private readonly validation: Pick<ValidationService, "validate">;
  private readonly active = new Map<string, ActiveOperation>();
  private readonly records = new Map<string, OperationRecord>();

  constructor(dependencies: OperationServiceDependencies = {}) {
    this.codex = dependencies.codexRunner ?? new CodexRunner();
    this.config = dependencies.configService ?? new ConfigService();
    this.dependencies = dependencies.dependencyService ?? new DependencyService();
    this.diff = dependencies.diffService ?? new DiffService();
    this.git = dependencies.gitService ?? new GitService();
    this.history = dependencies.historyService ?? new HistoryService();
    this.index = dependencies.projectIndexService ?? new ProjectIndexService(this.history);
    this.scanner = dependencies.projectScanner ?? new ProjectScanner();
    this.prompts = dependencies.promptBuilder ?? new PromptBuilder();
    this.safety = dependencies.safetyChecker ?? new SafetyChecker();
    this.validation = dependencies.validationService ?? new ValidationService();
  }

  begin(options: StartOperationOptions): OperationRecord {
    const root = path.resolve(options.root);
    if ([...this.active.values()].some((operation) => operation.record.projectRoot === root)) {
      throw new Error("Another Roblox Codex Assistant operation is already active for this project.");
    }
    const normalizedOptions = { ...options, root };
    const now = new Date().toISOString();
    const record: OperationRecord = {
      id: this.history.createOperationId(),
      projectRoot: root,
      projectHash: this.history.projectHash(root),
      task: options.task,
      request: options.request,
      status: "scanning",
      phaseMessage: "Scanning the Rojo project.",
      startedAt: now,
      updatedAt: now,
      changedFiles: [],
      files: [],
      diff: "",
      safetyReport: emptySafetyReport(),
      validationReport: emptyValidationReport(),
    };
    const active: ActiveOperation = {
      record,
      controller: new AbortController(),
      completion: Promise.resolve(record),
      options: normalizedOptions,
      cancelRequested: false,
    };
    this.records.set(record.id, record);
    this.active.set(record.id, active);
    active.completion = this.execute(active);
    return record;
  }

  async run(options: StartOperationOptions): Promise<OperationRecord> {
    const record = this.begin(options);
    return this.wait(record.id);
  }

  async wait(operationId: string): Promise<OperationRecord> {
    const active = this.active.get(operationId);
    if (active) {
      return active.completion;
    }
    const record = this.records.get(operationId);
    if (!record) {
      throw new Error(`Operation not found: ${operationId}`);
    }
    return record;
  }

  async get(root: string, operationId: string): Promise<OperationRecord | undefined> {
    const memoryRecord = this.records.get(operationId);
    if (memoryRecord?.projectRoot === path.resolve(root)) {
      return memoryRecord;
    }
    return this.history.get(root, operationId);
  }

  getActiveForProject(root: string): OperationRecord | undefined {
    const resolved = path.resolve(root);
    return [...this.active.values()].find((operation) => operation.record.projectRoot === resolved)?.record;
  }

  async accept(operationId: string): Promise<OperationRecord> {
    const active = this.requireAwaitingApproval(operationId);
    await this.history.assertCurrentState(active.record.projectRoot, active.record);
    active.record.status = "accepted";
    active.record.phaseMessage = "Changes accepted.";
    this.touch(active.record);
    try {
      await this.history.save(active.record);
      await this.history.remember(active.record);
    } finally {
      await this.finish(active);
    }
    return active.record;
  }

  async approveDependency(operationId: string): Promise<OperationRecord> {
    const active = this.requireDependencyApproval(operationId);
    if (!active.record.dependencyProposal) {
      throw new Error("The operation has no dependency proposal.");
    }
    active.record.dependencyProposal.status = "approved";
    active.packagesExistedBeforeDependency = await pathExists(path.join(active.record.projectRoot, "Packages"));
    active.record.status = "scanning";
    active.record.phaseMessage = `Installing ${active.record.dependencyProposal.package}@${active.record.dependencyProposal.version}.`;
    this.touch(active.record);
    await this.history.save(active.record);
    active.completion = this.resumeAfterDependencyApproval(active);
    return active.record;
  }

  async rejectDependency(operationId: string): Promise<OperationRecord> {
    const active = this.requireDependencyApproval(operationId);
    if (active.record.dependencyProposal) {
      active.record.dependencyProposal.status = "rejected";
    }
    active.record.status = "cancelled";
    active.record.phaseMessage = "Dependency proposal rejected; no project changes were kept.";
    this.touch(active.record);
    try {
      await this.history.save(active.record);
    } finally {
      await this.finish(active);
    }
    return active.record;
  }

  async revert(operationId: string): Promise<OperationRecord> {
    const active = this.requireAwaitingApproval(operationId);
    if (!active.snapshot || !active.changes) {
      throw new Error("The operation has no pending changes.");
    }
    await this.git.revertChanges(active.snapshot, active.changes);
    await this.cleanupGeneratedDependencyFiles(active);
    active.record.status = "reverted";
    active.record.phaseMessage = "Changes reverted.";
    this.touch(active.record);
    try {
      await this.history.save(active.record);
    } finally {
      await this.finish(active);
    }
    return active.record;
  }

  async cancel(operationId: string): Promise<OperationRecord> {
    const active = this.active.get(operationId);
    if (!active) {
      throw new Error(`Active operation not found: ${operationId}`);
    }
    active.cancelRequested = true;
    active.controller.abort();
    if (active.record.status === "awaiting_approval" || active.record.status === "awaiting_dependency_approval") {
      if (active.snapshot && active.changes) {
        await this.git.revertChanges(active.snapshot, active.changes);
        await this.cleanupGeneratedDependencyFiles(active);
      }
      active.record.status = "cancelled";
      active.record.phaseMessage = "Operation cancelled and pending changes reverted.";
      this.touch(active.record);
      try {
        await this.history.save(active.record);
      } finally {
        await this.finish(active);
      }
    }
    return active.record;
  }

  async cancelActiveForProject(root: string): Promise<void> {
    const active = [...this.active.values()].find((operation) => operation.record.projectRoot === path.resolve(root));
    if (!active) {
      return;
    }
    await this.cancel(active.record.id);
    await active.completion;
  }

  async validate(root: string): Promise<ProjectValidationReport> {
    const config = await this.config.load(root);
    const project = await this.scanner.scan(root, config);
    if (!project.isRojoProject) {
      throw new Error("No valid default.project.json was found.");
    }
    const changes: ChangeSet = {
      files: project.files.map((file) => ({ path: file.path, status: "modified" })),
    };
    const syntheticDiff = project.files.map((file) => [
      `diff -- ${file.path}`,
      ...(file.preview ?? "").split(/\r?\n/).map((line) => `+${line}`),
    ].join("\n")).join("\n");
    return {
      safetyReport: this.safety.check(syntheticDiff, changes, config),
      validationReport: await this.validation.validate(root, config),
    };
  }

  private async execute(active: ActiveOperation): Promise<OperationRecord> {
    const options = active.options;
    try {
      active.releaseLock = await this.history.acquireLock(options.root, active.record.id);
      active.config = await this.config.load(options.root);
      const project = await this.scanner.scan(options.root, active.config);
      if (!project.isRojoProject) {
        throw new Error("No valid default.project.json was found.");
      }

      const focusedProject = await this.focusProject(active, project);
      if (options.task === "plan" || options.task === "explain" || options.task === "explain_feature") {
        return await this.executeReadOnly(active, focusedProject);
      }

      active.snapshot = await this.git.captureSnapshot(options.root);
      if (
        active.snapshot.warnings.length > 0
        && (!active.snapshot.isGitRepository || active.snapshot.beforeGitStatus !== "")
      ) {
        throw new Error(
          `Cannot safely edit because the project snapshot is incomplete: ${active.snapshot.warnings.join(" ")}`,
        );
      }

      const proposal = await this.dependencies.propose(options.root, options.request, active.config);
      if (proposal) {
        active.record.dependencyProposal = proposal;
        active.record.status = "awaiting_dependency_approval";
        active.record.phaseMessage = `Approval required before installing ${proposal.package}@${proposal.version}.`;
        this.touch(active.record);
        await this.history.save(active.record);
        return active.record;
      }

      return await this.executeEdit(active, focusedProject);
    } catch (error) {
      return this.failAndFinish(active, error);
    }
  }

  private async focusProject(active: ActiveOperation, project: RojoProjectInfo): Promise<RojoProjectInfo> {
    if (!active.config) {
      throw new Error("Project configuration is unavailable.");
    }
    active.record.phaseMessage = "Building a focused project context.";
    this.touch(active.record);
    const context = await this.index.select(active.record.projectRoot, active.config, project, active.record.request);
    active.record.contextStats = context.stats;
    active.record.relatedFiles = context.relatedFiles;
    return { ...project, summary: context.summary };
  }

  private async executeReadOnly(active: ActiveOperation, project: RojoProjectInfo): Promise<OperationRecord> {
    const options = active.options;
    const prompt = options.task === "plan"
      ? this.prompts.buildPlanPrompt(options.request, project)
      : options.task === "explain_feature"
        ? this.prompts.buildExplainFeaturePrompt(options.request, project)
        : await this.explainPrompt(options, project);
    active.record.status = "running_codex";
    active.record.phaseMessage = "Running Codex in read-only mode.";
    this.touch(active.record);
    const result = await this.codex.run(prompt, {
      cwd: options.root,
      dryRun: Boolean(options.dryRun),
      readOnly: true,
      signal: active.controller.signal,
      streamOutput: options.streamOutput,
    });
    active.record.codexOutput = result.stdout || result.stderr;
    active.record.status = result.cancelled ? "cancelled" : result.exitCode === 0 ? "accepted" : "failed";
    active.record.phaseMessage = result.cancelled
      ? "Operation cancelled."
      : result.exitCode === 0
        ? "Read-only operation completed."
        : "Codex failed.";
    if (result.exitCode !== 0 && !result.cancelled) {
      active.record.error = `Codex exited with code ${result.exitCode}.`;
    }
    this.touch(active.record);
    await this.history.save(active.record);
    await this.history.remember(active.record);
    await this.finish(active);
    return active.record;
  }

  private async executeEdit(active: ActiveOperation, project: RojoProjectInfo): Promise<OperationRecord> {
    const options = active.options;
    try {
      if (!active.config || !active.snapshot || (options.task !== "generate" && options.task !== "fix")) {
        throw new Error("The edit operation was not initialized correctly.");
      }
      active.record.status = "running_codex";
      active.record.phaseMessage = "Running Codex with workspace-write access.";
      this.touch(active.record);
      const prompt = this.prompts.buildEditPrompt(options.task, options.request, project, active.config);
      const result = await this.codex.run(prompt, {
        cwd: options.root,
        dryRun: Boolean(options.dryRun),
        readOnly: false,
        signal: active.controller.signal,
        streamOutput: options.streamOutput,
      });
      active.record.codexOutput = result.stdout || result.stderr;
      active.changes = await this.git.detectChanges(active.snapshot);
      active.record.changedFiles = active.changes.files;

      if (result.cancelled || active.cancelRequested) {
        await this.revertAndStore(active, "cancelled");
        return active.record;
      }
      if (active.changes.files.length === 0) {
        active.record.status = result.exitCode === 0 ? "accepted" : "failed";
        active.record.phaseMessage = result.exitCode === 0 ? "Operation completed without file changes." : "Codex failed.";
        if (result.exitCode !== 0) {
          active.record.error = `Codex exited with code ${result.exitCode}.`;
        }
        this.touch(active.record);
        await this.history.save(active.record);
        await this.history.remember(active.record);
        await this.finish(active);
        return active.record;
      }

      active.record.diff = await this.diff.createDiff(active.snapshot, active.changes);
      const managedPaths = active.record.dependencyProposal?.status === "installed"
        ? this.dependencies.managedPaths()
        : [];
      active.record.safetyReport = this.safety.check(active.record.diff, active.changes, active.config, managedPaths);
      active.record.status = "validating";
      active.record.phaseMessage = "Running safety checks and project validators.";
      this.touch(active.record);
      active.record.validationReport = await this.validation.validate(
        options.root,
        active.config,
        active.controller.signal,
      );
      active.record.files = await this.history.buildFileStates(active.snapshot, active.changes);
      await this.history.save(active.record, active.snapshot);

      if (active.record.safetyReport.blocked || active.record.validationReport.blocked) {
        await this.revertAndStore(active, "blocked");
        return active.record;
      }

      active.record.status = "awaiting_approval";
      active.record.phaseMessage = "Review the proposed diff, safety findings, and validation results.";
      this.touch(active.record);
      await this.history.save(active.record);
      return active.record;
    } catch (error) {
      return this.failAndFinish(active, error);
    }
  }

  private async resumeAfterDependencyApproval(active: ActiveOperation): Promise<OperationRecord> {
    try {
      if (!active.record.dependencyProposal || !active.config) {
        throw new Error("The dependency proposal is unavailable.");
      }
      await this.dependencies.install(active.record.projectRoot, active.record.dependencyProposal);
      active.record.dependencyProposal.status = "installed";
      active.record.phaseMessage = "Dependency installed; rebuilding focused context.";
      this.touch(active.record);
      const project = await this.scanner.scan(active.record.projectRoot, active.config);
      return this.executeEdit(active, await this.focusProject(active, project));
    } catch (error) {
      return this.failAndFinish(active, error);
    }
  }

  private async failAndFinish(active: ActiveOperation, error: unknown): Promise<OperationRecord> {
    active.record.error = errorMessage(error);
    try {
      if (active.snapshot) {
        active.changes = active.changes ?? await this.git.detectChanges(active.snapshot);
        if (active.changes.files.length > 0) {
          active.record.changedFiles = active.changes.files;
          active.record.files = await this.history.buildFileStates(active.snapshot, active.changes);
          active.record.diff = active.record.diff || await this.diff.createDiff(active.snapshot, active.changes);
          await this.history.save(active.record, active.snapshot);
          await this.git.revertChanges(active.snapshot, active.changes);
          await this.cleanupGeneratedDependencyFiles(active);
        }
      }
    } catch (rollbackError) {
      active.record.error += ` Rollback also failed: ${errorMessage(rollbackError)}`;
    }
    active.record.status = active.cancelRequested ? "cancelled" : "failed";
    active.record.phaseMessage = active.cancelRequested
      ? "Operation cancelled and changes reverted."
      : "Operation failed and changes reverted.";
    this.touch(active.record);
    await this.history.save(active.record).catch(() => undefined);
    await this.finish(active);
    return active.record;
  }

  private async explainPrompt(options: StartOperationOptions, project: RojoProjectInfo): Promise<string> {
    if (!options.file) {
      throw new Error("The explain operation requires a file path.");
    }
    const absolutePath = safeAbsolutePath(options.root, options.file);
    const extension = path.extname(absolutePath).toLowerCase();
    if (extension !== ".lua" && extension !== ".luau") {
      throw new Error("The explain command accepts only .lua and .luau files.");
    }
    const stat = await fs.stat(absolutePath);
    if (stat.size > 200_000) {
      throw new Error("The selected file is too large to explain safely (maximum 200 KB).");
    }
    const content = await fs.readFile(absolutePath, "utf8");
    const relative = path.relative(options.root, absolutePath).replaceAll("\\", "/");
    return this.prompts.buildExplainPrompt(relative, content, project);
  }

  private async revertAndStore(
    active: ActiveOperation,
    status: Extract<OperationRecord["status"], "blocked" | "cancelled">,
  ): Promise<void> {
    if (active.snapshot && active.changes) {
      await this.git.revertChanges(active.snapshot, active.changes);
      await this.cleanupGeneratedDependencyFiles(active);
    }
    active.record.status = status;
    active.record.phaseMessage = status === "blocked"
      ? "A hard safety or validation block reverted the changes."
      : "Operation cancelled and changes reverted.";
    this.touch(active.record);
    await this.history.save(active.record);
    await this.finish(active);
  }

  private requireAwaitingApproval(operationId: string): ActiveOperation {
    const active = this.active.get(operationId);
    if (!active || active.record.status !== "awaiting_approval") {
      throw new Error("Operation is not awaiting approval.");
    }
    return active;
  }

  private async cleanupGeneratedDependencyFiles(active: ActiveOperation): Promise<void> {
    if (
      active.record.dependencyProposal
      && active.record.dependencyProposal.status !== "proposed"
      && active.record.dependencyProposal.status !== "rejected"
      && active.packagesExistedBeforeDependency === false
    ) {
      await fs.rm(path.join(active.record.projectRoot, "Packages"), { recursive: true, force: true });
    } else if (active.record.dependencyProposal && active.packagesExistedBeforeDependency === true) {
      await this.dependencies.reconcile(active.record.projectRoot);
    }
  }

  private requireDependencyApproval(operationId: string): ActiveOperation {
    const active = this.active.get(operationId);
    if (!active || active.record.status !== "awaiting_dependency_approval") {
      throw new Error("Operation is not awaiting dependency approval.");
    }
    return active;
  }

  private async finish(active: ActiveOperation): Promise<void> {
    if (active.snapshot) {
      await this.git.cleanupSnapshot(active.snapshot).catch(() => undefined);
    }
    await active.releaseLock?.().catch(() => undefined);
    this.active.delete(active.record.id);
  }

  private touch(record: OperationRecord): void {
    record.updatedAt = new Date().toISOString();
  }
}

function emptySafetyReport(): SafetyReport {
  return { findings: [], blocked: false };
}

function emptyValidationReport(): ValidationReport {
  return { results: [], blocked: false };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}
