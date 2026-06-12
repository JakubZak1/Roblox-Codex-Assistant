import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GitService } from "../src/gitService";
import { HistoryService } from "../src/historyService";
import { runCommand } from "../src/utils/shell";
import { operationRecord } from "./helpers";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("snapshots and local history", () => {
  it("restores changes without Git", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-snapshot-"));
    roots.push(root);
    await fs.mkdir(path.join(root, "src"));
    const file = path.join(root, "src", "Main.lua");
    await fs.writeFile(file, "before\n");
    const git = new GitService();
    const snapshot = await git.captureSnapshot(root);
    await fs.writeFile(file, "after\n");
    await fs.writeFile(path.join(root, "src", "New.lua"), "new\n");
    const changes = await git.detectChanges(snapshot);

    await git.revertChanges(snapshot, changes);
    expect(await fs.readFile(file, "utf8")).toBe("before\n");
    await expect(fs.stat(path.join(root, "src", "New.lua"))).rejects.toThrow();
    await git.cleanupSnapshot(snapshot);
  });

  it("stores an accepted operation and refuses a conflicting historical revert", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-history-project-"));
    const data = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-history-data-"));
    roots.push(root, data);
    await fs.mkdir(path.join(root, "src"));
    const file = path.join(root, "src", "Main.lua");
    await fs.writeFile(file, "before\n");
    const git = new GitService();
    const history = new HistoryService(data);
    const snapshot = await git.captureSnapshot(root);
    await fs.writeFile(file, "after\n");
    const changes = await git.detectChanges(snapshot);
    const record = operationRecord(root);
    record.id = history.createOperationId();
    record.projectHash = history.projectHash(root);
    record.status = "accepted";
    record.changedFiles = changes.files;
    record.files = await history.buildFileStates(snapshot, changes);
    await history.save(record, snapshot);

    await fs.writeFile(file, "newer work\n");
    await expect(history.revert(root, record.id)).rejects.toThrow("changed");
    expect(await fs.readFile(file, "utf8")).toBe("newer work\n");
    await git.cleanupSnapshot(snapshot);
  });

  it("preserves pre-existing dirty work during rollback", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-dirty-"));
    roots.push(root);
    await fs.mkdir(path.join(root, "src"));
    const file = path.join(root, "src", "Main.lua");
    await fs.writeFile(file, "committed\n");
    await runCommand("git", ["init"], { cwd: root });
    await runCommand("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await runCommand("git", ["config", "user.name", "Test"], { cwd: root });
    await runCommand("git", ["add", "."], { cwd: root });
    await runCommand("git", ["commit", "-m", "initial"], { cwd: root });
    await fs.writeFile(file, "user dirty work\n");
    const git = new GitService();
    const snapshot = await git.captureSnapshot(root);
    await fs.writeFile(file, "codex change\n");
    const changes = await git.detectChanges(snapshot);
    const result = await git.revertChanges(snapshot, changes);
    expect(result.method).toBe("snapshot");
    expect(await fs.readFile(file, "utf8")).toBe("user dirty work\n");
    await git.cleanupSnapshot(snapshot);
  });

  it("uses Git plus byte-exact snapshot restoration for a clean repository", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-clean-"));
    roots.push(root);
    await fs.mkdir(path.join(root, "src"));
    const file = path.join(root, "src", "Main.lua");
    await fs.writeFile(file, "before\n");
    await runCommand("git", ["init"], { cwd: root });
    await runCommand("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await runCommand("git", ["config", "user.name", "Test"], { cwd: root });
    await runCommand("git", ["add", "."], { cwd: root });
    await runCommand("git", ["commit", "-m", "initial"], { cwd: root });
    const git = new GitService();
    const snapshot = await git.captureSnapshot(root);
    await fs.writeFile(file, "after\n");
    const changes = await git.detectChanges(snapshot);
    const result = await git.revertChanges(snapshot, changes);
    expect(result.method).toBe("git");
    expect(await fs.readFile(file, "utf8")).toBe("before\n");
    await git.cleanupSnapshot(snapshot);
  });
});
