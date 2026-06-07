export type AssistantTask = "generate" | "fix" | "explain";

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

export interface CodexRunnerOptions {
  command?: string;
  baseArgs?: string[];
}

export interface CodexRunOptions {
  cwd: string;
  dryRun: boolean;
  readOnly: boolean;
}

export interface CodexRunResult {
  exitCode: number;
  invoked: boolean;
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

export interface RevertResult {
  method: "git" | "snapshot";
  warnings: string[];
}
