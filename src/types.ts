export type AssistantTask = "generate" | "fix" | "explain" | "explain_feature" | "plan";

export type OperationStatus =
  | "scanning"
  | "running_codex"
  | "awaiting_dependency_approval"
  | "validating"
  | "awaiting_approval"
  | "accepted"
  | "reverted"
  | "blocked"
  | "cancelled"
  | "failed";

export type ValidationRequirement = "required" | "optional" | "disabled";

export interface AssistantConfig {
  $schema?: string;
  sourceDirectories: string[];
  ignoredPaths: string[];
  allowedExtensions: string[];
  validation: {
    rojoBuild: ValidationRequirement;
    selene: ValidationRequirement;
    stylua: ValidationRequirement;
  };
  safety: {
    maxDeletedFiles: number;
    warnOnHttpService: boolean;
    warnOnMarketplaceService: boolean;
  };
  dependencies: {
    wally: {
      enabled: boolean;
    };
  };
}

export interface ProjectFileSummary {
  path: string;
  size: number;
  preview?: string;
  truncated: boolean;
}

export interface ImportantFolder {
  name: string;
  detected: boolean;
  paths: string[];
}

export interface RojoProjectInfo {
  root: string;
  isRojoProject: boolean;
  projectFilePath?: string;
  projectFilePreview?: string;
  files: ProjectFileSummary[];
  importantFolders: ImportantFolder[];
  warnings: string[];
  summary: string;
}

export type ScriptKind = "server" | "client" | "module" | "other";

export interface ProjectIndexEntry {
  path: string;
  hash: string;
  size: number;
  mtimeMs: number;
  scriptKind: ScriptKind;
  services: string[];
  requires: string[];
  remotes: string[];
  keywords: string[];
  preview: string;
}

export interface ProjectIndex {
  version: 1;
  generatedAt: string;
  entries: ProjectIndexEntry[];
}

export interface RelatedFile {
  path: string;
  score: number;
  reason: string;
}

export interface ContextStats {
  selectedFileCount: number;
  totalCharacters: number;
  cacheHits: number;
  cacheMisses: number;
}

export interface ContextSelection {
  summary: string;
  relatedFiles: RelatedFile[];
  stats: ContextStats;
}

export interface ProjectMemoryEntry {
  operationId: string;
  task: AssistantTask;
  request: string;
  summary: string;
  createdAt: string;
}

export interface CuratedPackage {
  alias: string;
  package: string;
  version: string;
  description: string;
  keywords: string[];
}

export type DependencyProposalStatus = "proposed" | "approved" | "rejected" | "installed";

export interface DependencyProposal {
  alias: string;
  package: string;
  version: string;
  reason: string;
  requiresSetup: boolean;
  status: DependencyProposalStatus;
}

export interface DependencyStatus {
  wallyAvailable: boolean;
  manifestExists: boolean;
  lockfileExists: boolean;
  packagesMappingExists: boolean;
  installedPackages: string[];
}

export interface CodexRunnerOptions {
  command?: string;
  baseArgs?: string[];
}

export interface CodexRunOptions {
  cwd: string;
  dryRun: boolean;
  readOnly: boolean;
  signal?: AbortSignal;
  streamOutput?: boolean;
}

export interface CodexRunResult {
  exitCode: number;
  invoked: boolean;
  cancelled: boolean;
  stdout: string;
  stderr: string;
}

export interface FileSnapshotEntry {
  relativePath: string;
  backupPath?: string;
  size: number;
  mtimeMs: number;
  hash?: string;
}

export interface ProjectSnapshot {
  root: string;
  tempDir: string;
  isGitRepository: boolean;
  beforeGitStatus: string;
  files: Map<string, FileSnapshotEntry>;
  warnings: string[];
}

export type ChangeStatus = "added" | "modified" | "deleted";

export interface ChangedFile {
  path: string;
  status: ChangeStatus;
}

export interface ChangeSet {
  files: ChangedFile[];
}

export type SafetySeverity = "warning" | "block";

export interface SafetyFinding {
  severity: SafetySeverity;
  message: string;
  file?: string;
}

export interface SafetyReport {
  findings: SafetyFinding[];
  blocked: boolean;
}

export type ValidationStatus = "passed" | "warning" | "failed" | "skipped";

export interface ValidationResult {
  name: "rojoBuild" | "selene" | "stylua";
  status: ValidationStatus;
  required: boolean;
  message: string;
  output?: string;
}

export interface ValidationReport {
  results: ValidationResult[];
  blocked: boolean;
}

export interface ProjectValidationReport {
  safetyReport: SafetyReport;
  validationReport: ValidationReport;
}

export interface RevertResult {
  method: "git" | "snapshot" | "history";
  warnings: string[];
}

export interface StoredFileState extends ChangedFile {
  beforeHash?: string;
  afterHash?: string;
  backupRelativePath?: string;
}

export interface OperationRecord {
  id: string;
  projectRoot: string;
  projectHash: string;
  task: AssistantTask;
  request: string;
  status: OperationStatus;
  startedAt: string;
  updatedAt: string;
  changedFiles: ChangedFile[];
  files: StoredFileState[];
  diff: string;
  safetyReport: SafetyReport;
  validationReport: ValidationReport;
  phaseMessage?: string;
  contextStats?: ContextStats;
  dependencyProposal?: DependencyProposal;
  relatedFiles?: RelatedFile[];
  codexOutput?: string;
  error?: string;
}

export interface StartOperationOptions {
  root: string;
  task: AssistantTask;
  request: string;
  file?: string;
  dryRun?: boolean;
  streamOutput?: boolean;
}

export interface DoctorCheck {
  name: string;
  required: boolean;
  available: boolean;
  version?: string;
  message: string;
}
