import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ChangeSet,
  OperationRecord,
  ProjectMemoryEntry,
  ProjectSnapshot,
  RevertResult,
  StoredFileState,
} from "./types";
import { safeAbsolutePath } from "./gitService";
import { runCommand } from "./utils/shell";

const MAX_OPERATIONS = 50;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1_000;

export class HistoryService {
  readonly baseDirectory: string;

  constructor(baseDirectory = defaultDataDirectory()) {
    this.baseDirectory = baseDirectory;
  }

  createOperationId(): string {
    return randomUUID();
  }

  projectHash(root: string): string {
    const normalized = process.platform === "win32" ? path.resolve(root).toLowerCase() : path.resolve(root);
    return createHash("sha256").update(normalized).digest("hex").slice(0, 20);
  }

  projectDataDirectory(root: string): string {
    return path.join(this.baseDirectory, "projects", this.projectHash(root));
  }

  async projectMemory(root: string): Promise<ProjectMemoryEntry[]> {
    try {
      return JSON.parse(await fs.readFile(path.join(this.projectDataDirectory(root), "memory.json"), "utf8")) as ProjectMemoryEntry[];
    } catch {
      return [];
    }
  }

  async remember(record: OperationRecord): Promise<void> {
    if (record.status !== "accepted") {
      return;
    }
    const memory = await this.projectMemory(record.projectRoot);
    const entry: ProjectMemoryEntry = {
      operationId: record.id,
      task: record.task,
      request: record.request,
      summary: compactSummary(record.codexOutput ?? record.request),
      createdAt: record.updatedAt,
    };
    const updated = [entry, ...memory.filter((item) => item.operationId !== record.id)].slice(0, 20);
    const directory = this.projectDataDirectory(record.projectRoot);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, "memory.json"), `${JSON.stringify(updated, null, 2)}\n`, "utf8");
  }

  async buildFileStates(snapshot: ProjectSnapshot, changes: ChangeSet): Promise<StoredFileState[]> {
    const states: StoredFileState[] = [];
    for (const file of changes.files) {
      const before = snapshot.files.get(file.path);
      let afterHash: string | undefined;
      if (file.status !== "deleted") {
        afterHash = await hashFile(safeAbsolutePath(snapshot.root, file.path));
      }
      states.push({
        ...file,
        beforeHash: before?.hash,
        afterHash,
        backupRelativePath: before?.backupPath ? `backups/${file.path}` : undefined,
      });
    }
    return states;
  }

  async save(record: OperationRecord, snapshot?: ProjectSnapshot): Promise<void> {
    const operationDirectory = this.operationDirectory(record.projectHash, record.id);
    await fs.mkdir(operationDirectory, { recursive: true });

    if (snapshot) {
      for (const file of record.files) {
        const source = snapshot.files.get(file.path)?.backupPath;
        if (!source || !file.backupRelativePath) {
          continue;
        }
        const destination = path.join(operationDirectory, file.backupRelativePath);
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await fs.copyFile(source, destination);
      }
    }

    await fs.writeFile(
      path.join(operationDirectory, "operation.json"),
      `${JSON.stringify(record, null, 2)}\n`,
      "utf8",
    );
    await fs.writeFile(path.join(operationDirectory, "diff.patch"), record.diff, "utf8");
    await this.prune(record.projectHash);
  }

  async list(root: string): Promise<OperationRecord[]> {
    const projectHash = this.projectHash(root);
    const operationsDirectory = this.operationsDirectory(projectHash);
    let entries;
    try {
      entries = await fs.readdir(operationsDirectory, { withFileTypes: true });
    } catch {
      return [];
    }

    const records = await Promise.all(entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => this.read(projectHash, entry.name).catch(() => undefined)));
    return records
      .filter((record): record is OperationRecord => Boolean(record))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async get(root: string, operationId: string): Promise<OperationRecord | undefined> {
    try {
      return await this.read(this.projectHash(root), operationId);
    } catch {
      return undefined;
    }
  }

  async revert(root: string, operationId: string): Promise<RevertResult> {
    const record = await this.get(root, operationId);
    if (!record) {
      throw new Error(`Operation not found: ${operationId}`);
    }
    if (record.status !== "accepted") {
      throw new Error("Only an accepted operation can be reverted from history.");
    }

    const releaseLock = await this.acquireLock(root, `revert-${operationId}`);
    try {
      await this.assertCurrentState(root, record);

      const operationDirectory = this.operationDirectory(record.projectHash, record.id);
      for (const file of record.files) {
        const absolutePath = safeAbsolutePath(root, file.path);
        if (file.status === "added") {
          await fs.rm(absolutePath, { force: true });
          continue;
        }
        if (!file.backupRelativePath) {
          throw new Error(`No backup is available for ${file.path}.`);
        }
        await fs.mkdir(path.dirname(absolutePath), { recursive: true });
        await fs.copyFile(path.join(operationDirectory, file.backupRelativePath), absolutePath);
      }

      const warnings = await reconcileHistoricalDependency(root, record);
      record.status = "reverted";
      record.updatedAt = new Date().toISOString();
      await this.save(record);
      return { method: "history", warnings };
    } finally {
      await releaseLock();
    }
  }

  async assertCurrentState(root: string, record: OperationRecord): Promise<void> {
    const conflicts: string[] = [];
    for (const file of record.files) {
      const currentHash = await optionalHash(safeAbsolutePath(root, file.path));
      if (currentHash !== file.afterHash) {
        conflicts.push(file.path);
      }
    }
    if (conflicts.length > 0) {
      throw new Error(`Files changed after the operation began: ${conflicts.join(", ")}`);
    }
  }

  async acquireLock(root: string, operationId: string): Promise<() => Promise<void>> {
    const lockDirectory = path.join(this.baseDirectory, "locks");
    const lockPath = path.join(lockDirectory, `${this.projectHash(root)}.lock`);
    await fs.mkdir(lockDirectory, { recursive: true });
    try {
      const handle = await fs.open(lockPath, "wx");
      await handle.writeFile(JSON.stringify({ operationId, pid: process.pid, createdAt: new Date().toISOString() }));
      await handle.close();
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) {
        throw new Error(`Could not acquire the project operation lock: ${errorMessage(error)}`);
      }
      try {
        const lock = JSON.parse(await fs.readFile(lockPath, "utf8")) as { createdAt?: string; pid?: number };
        const expired = Boolean(lock.createdAt && Date.parse(lock.createdAt) < Date.now() - 4 * 60 * 60 * 1_000);
        const deadProcess = typeof lock.pid === "number" && !isProcessAlive(lock.pid);
        if (expired || deadProcess) {
          await fs.rm(lockPath, { force: true });
          return this.acquireLock(root, operationId);
        }
      } catch {
        // Preserve the lock when it cannot be inspected safely.
      }
      throw new Error("Another Roblox Codex Assistant operation is already active for this project.");
    }
    return async () => {
      await fs.rm(lockPath, { force: true });
    };
  }

  private async read(projectHash: string, operationId: string): Promise<OperationRecord> {
    return JSON.parse(await fs.readFile(
      path.join(this.operationDirectory(projectHash, operationId), "operation.json"),
      "utf8",
    )) as OperationRecord;
  }

  private async prune(projectHash: string): Promise<void> {
    const records = await this.listByHash(projectHash);
    const cutoff = Date.now() - MAX_AGE_MS;
    for (const [index, record] of records.entries()) {
      if (index >= MAX_OPERATIONS || Date.parse(record.startedAt) < cutoff) {
        await fs.rm(this.operationDirectory(projectHash, record.id), { recursive: true, force: true });
      }
    }
  }

  private async listByHash(projectHash: string): Promise<OperationRecord[]> {
    const operationsDirectory = this.operationsDirectory(projectHash);
    let entries;
    try {
      entries = await fs.readdir(operationsDirectory, { withFileTypes: true });
    } catch {
      return [];
    }
    const records = await Promise.all(entries.filter((entry) => entry.isDirectory())
      .map((entry) => this.read(projectHash, entry.name).catch(() => undefined)));
    return records.filter((record): record is OperationRecord => Boolean(record))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  private operationsDirectory(projectHash: string): string {
    return path.join(this.baseDirectory, "projects", projectHash, "operations");
  }

  private operationDirectory(projectHash: string, operationId: string): string {
    return path.join(this.operationsDirectory(projectHash), operationId);
  }
}

async function reconcileHistoricalDependency(root: string, record: OperationRecord): Promise<string[]> {
  if (record.dependencyProposal?.status !== "installed") {
    return [];
  }
  const manifestChange = record.files.find((file) => file.path === "wally.toml");
  if (manifestChange?.status === "added") {
    await fs.rm(path.join(root, "Packages"), { recursive: true, force: true });
    return [];
  }
  try {
    const result = await runCommand("wally", ["install"], { cwd: root });
    return result.exitCode === 0
      ? []
      : [result.stderr.trim() || result.stdout.trim() || "Could not reconcile Wally packages after historical revert."];
  } catch (error) {
    return [`Could not reconcile Wally packages after historical revert: ${errorMessage(error)}`];
  }
}

function compactSummary(value: string): string {
  const compact = value.replace(/\s+/g, " ").trim();
  return compact.length > 600 ? `${compact.slice(0, 597)}...` : compact;
}

export async function hashFile(filePath: string): Promise<string> {
  const content = await fs.readFile(filePath);
  return createHash("sha256").update(content).digest("hex");
}

async function optionalHash(filePath: string): Promise<string | undefined> {
  try {
    return await hashFile(filePath);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

function defaultDataDirectory(): string {
  if (process.env.ROBLOX_CODEX_DATA_DIR) {
    return path.resolve(process.env.ROBLOX_CODEX_DATA_DIR);
  }
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, "roblox-codex-assistant");
  }
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share"), "roblox-codex-assistant");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(error instanceof Error && "code" in error && error.code === "ESRCH");
  }
}
