import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ChangedFile,
  ChangeSet,
  FileSnapshotEntry,
  ProjectSnapshot,
  RevertResult,
} from "./types";
import { runCommand } from "./utils/shell";

const IGNORED_DIRECTORIES = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".vscode",
  ".idea",
]);

const MAX_BACKUP_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BACKUP_BYTES = 150 * 1024 * 1024;

export class GitService {
  async isGitRepository(root: string): Promise<boolean> {
    try {
      const result = await runCommand("git", ["rev-parse", "--is-inside-work-tree"], { cwd: root });
      return result.exitCode === 0 && result.stdout.trim() === "true";
    } catch {
      return false;
    }
  }

  async getStatus(root: string): Promise<string> {
    try {
      const result = await runCommand("git", ["status", "--short"], { cwd: root });
      return result.exitCode === 0 ? result.stdout.trim() : "";
    } catch {
      return "";
    }
  }

  async captureSnapshot(root: string): Promise<ProjectSnapshot> {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-assistant-"));
    const isGitRepository = await this.isGitRepository(root);
    const beforeGitStatus = isGitRepository ? await this.getStatus(root) : "";
    const files = new Map<string, FileSnapshotEntry>();
    const warnings: string[] = [];
    let totalBackupBytes = 0;

    for (const absolutePath of await listProjectFiles(root)) {
      const stat = await fs.stat(absolutePath);
      const relative = relativePath(root, absolutePath);
      const canBackUp =
        stat.size <= MAX_BACKUP_FILE_BYTES
        && totalBackupBytes + stat.size <= MAX_TOTAL_BACKUP_BYTES;
      let backupPath: string | undefined;
      let hash: string | undefined;

      if (canBackUp) {
        backupPath = path.join(tempDir, relative);
        await fs.mkdir(path.dirname(backupPath), { recursive: true });
        await fs.copyFile(absolutePath, backupPath);
        hash = await hashFile(absolutePath);
        totalBackupBytes += stat.size;
      } else {
        warnings.push(`Could not fully snapshot large file: ${relative}`);
      }

      files.set(relative, {
        relativePath: relative,
        backupPath,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        hash,
      });
    }

    return {
      root,
      tempDir,
      isGitRepository,
      beforeGitStatus,
      files,
      warnings,
    };
  }

  async detectChanges(snapshot: ProjectSnapshot): Promise<ChangeSet> {
    const currentFiles = new Map<string, string>();
    for (const absolutePath of await listProjectFiles(snapshot.root)) {
      currentFiles.set(relativePath(snapshot.root, absolutePath), absolutePath);
    }

    const changes: ChangedFile[] = [];
    for (const [relative, entry] of snapshot.files) {
      const currentPath = currentFiles.get(relative);
      if (!currentPath) {
        changes.push({ path: relative, status: "deleted" });
        continue;
      }

      const currentStat = await fs.stat(currentPath);
      const changed = entry.hash
        ? entry.hash !== await hashFile(currentPath)
        : entry.size !== currentStat.size || entry.mtimeMs !== currentStat.mtimeMs;
      if (changed) {
        changes.push({ path: relative, status: "modified" });
      }
      currentFiles.delete(relative);
    }

    for (const relative of currentFiles.keys()) {
      changes.push({ path: relative, status: "added" });
    }

    changes.sort((a, b) => a.path.localeCompare(b.path));
    return { files: changes };
  }

  async revertChanges(snapshot: ProjectSnapshot, changes: ChangeSet): Promise<RevertResult> {
    if (snapshot.isGitRepository && snapshot.beforeGitStatus === "") {
      try {
        await this.revertCleanGitRepository(snapshot, changes);
        return { method: "git", warnings: [] };
      } catch (error) {
        const result = await this.revertFromSnapshot(snapshot, changes);
        result.warnings.unshift(`Git rollback failed; used the project snapshot instead: ${errorMessage(error)}`);
        return result;
      }
    }

    return this.revertFromSnapshot(snapshot, changes);
  }

  async cleanupSnapshot(snapshot: ProjectSnapshot): Promise<void> {
    await fs.rm(snapshot.tempDir, { recursive: true, force: true });
  }

  private async revertCleanGitRepository(
    snapshot: ProjectSnapshot,
    changes: ChangeSet,
  ): Promise<void> {
    const root = snapshot.root;
    const existingPaths = changes.files
      .filter((file) => file.status !== "added")
      .map((file) => file.path);
    const addedPaths = changes.files
      .filter((file) => file.status === "added")
      .map((file) => file.path);

    for (const chunk of chunks(existingPaths, 100)) {
      const result = await runCommand(
        "git",
        ["restore", "--worktree", "--staged", "--", ...chunk],
        { cwd: root },
      );
      if (result.exitCode !== 0) {
        throw new Error(result.stderr.trim() || "git restore failed");
      }
    }

    for (const chunk of chunks(addedPaths, 100)) {
      const result = await runCommand(
        "git",
        ["rm", "--cached", "--ignore-unmatch", "--quiet", "--", ...chunk],
        { cwd: root },
      );
      if (result.exitCode !== 0) {
        throw new Error(result.stderr.trim() || "git index cleanup failed");
      }
    }

    for (const file of changes.files) {
      const absolutePath = safeAbsolutePath(root, file.path);
      if (file.status !== "added") {
        const backupPath = snapshot.files.get(file.path)?.backupPath;
        if (backupPath) {
          await fs.mkdir(path.dirname(absolutePath), { recursive: true });
          await fs.copyFile(backupPath, absolutePath);
        }
        continue;
      }
      await fs.rm(absolutePath, { force: true });
    }
  }

  private async revertFromSnapshot(
    snapshot: ProjectSnapshot,
    changes: ChangeSet,
  ): Promise<RevertResult> {
    const warnings: string[] = [];

    for (const file of changes.files) {
      const absolutePath = safeAbsolutePath(snapshot.root, file.path);
      if (file.status === "added") {
        await fs.rm(absolutePath, { force: true });
        continue;
      }

      const entry = snapshot.files.get(file.path);
      if (!entry?.backupPath) {
        warnings.push(`Could not restore ${file.path}; it was too large to snapshot.`);
        continue;
      }

      await fs.mkdir(path.dirname(absolutePath), { recursive: true });
      await fs.copyFile(entry.backupPath, absolutePath);
    }

    return { method: "snapshot", warnings };
  }
}

export function safeAbsolutePath(root: string, relative: string): string {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(root, relative);
  const prefix = `${resolvedRoot}${path.sep}`;
  if (resolved !== resolvedRoot && !resolved.startsWith(prefix)) {
    throw new Error(`Path escapes project root: ${relative}`);
  }
  return resolved;
}

async function listProjectFiles(root: string): Promise<string[]> {
  const result: string[] = [];

  const visit = async (directory: string): Promise<void> => {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && IGNORED_DIRECTORIES.has(entry.name)) {
        continue;
      }

      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(absolutePath);
      } else if (entry.isFile()) {
        result.push(absolutePath);
      }
    }
  };

  await visit(root);
  return result;
}

async function hashFile(filePath: string): Promise<string> {
  const content = await fs.readFile(filePath);
  return createHash("sha256").update(content).digest("hex");
}

function relativePath(root: string, absolutePath: string): string {
  return path.relative(root, absolutePath).split(path.sep).join("/");
}

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
