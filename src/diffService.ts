import { promises as fs } from "node:fs";
import path from "node:path";
import { ChangeSet, ChangedFile, ProjectSnapshot } from "./types";
import { safeAbsolutePath } from "./gitService";
import { runCommand } from "./utils/shell";

export class DiffService {
  async createDiff(snapshot: ProjectSnapshot, changes: ChangeSet): Promise<string> {
    const sections: string[] = [];
    for (const file of changes.files) {
      sections.push(await this.diffFile(snapshot, file));
    }
    return sections.filter(Boolean).join("\n");
  }

  private async diffFile(snapshot: ProjectSnapshot, file: ChangedFile): Promise<string> {
    const beforePath = snapshot.files.get(file.path)?.backupPath;
    const afterPath = safeAbsolutePath(snapshot.root, file.path);
    const left = file.status === "added" ? nullDevice() : beforePath;
    const right = file.status === "deleted" ? nullDevice() : afterPath;

    if (!left || (!right && file.status !== "deleted")) {
      return this.fallbackDiff(snapshot, file);
    }

    try {
      const result = await runCommand(
        "git",
        ["diff", "--no-index", "--no-color", "--unified=3", "--", left, right],
        { cwd: snapshot.root },
      );
      if (result.exitCode === 0 || result.exitCode === 1) {
        return normalizeDiffLabels(result.stdout, snapshot, file.path);
      }
    } catch {
      // Fall through to the readable fallback below.
    }

    return this.fallbackDiff(snapshot, file);
  }

  private async fallbackDiff(snapshot: ProjectSnapshot, file: ChangedFile): Promise<string> {
    const header = `diff -- ${file.path} (${file.status})`;
    if (file.status === "deleted") {
      return `${header}\n[File deleted; a textual diff is unavailable.]`;
    }

    const absolutePath = safeAbsolutePath(snapshot.root, file.path);
    try {
      const content = await fs.readFile(absolutePath, "utf8");
      return `${header}\n${content.split(/\r?\n/).map((line) => `+${line}`).join("\n")}`;
    } catch {
      return `${header}\n[Binary file or textual diff unavailable.]`;
    }
  }
}

function normalizeDiffLabels(diff: string, snapshot: ProjectSnapshot, filePath: string): string {
  const normalizedTemp = snapshot.tempDir.split(path.sep).join("/");
  const normalizedRoot = snapshot.root.split(path.sep).join("/");
  return diff
    .split(/\r?\n/)
    .map((line) => {
      if (!line.startsWith("diff --git ") && !line.startsWith("--- ") && !line.startsWith("+++ ")) {
        return line;
      }
      return line
        .split(normalizedTemp).join("a")
        .split(normalizedRoot).join("b")
        .replace(new RegExp(`a/${escapeRegExp(filePath)}`, "g"), `a/${filePath}`)
        .replace(new RegExp(`b/${escapeRegExp(filePath)}`, "g"), `b/${filePath}`);
    })
    .join("\n");
}

function nullDevice(): string {
  return process.platform === "win32" ? "NUL" : "/dev/null";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
