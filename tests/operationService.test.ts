import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HistoryService } from "../src/historyService";
import { OperationService } from "../src/operationService";
import { CodexRunOptions, CodexRunResult } from "../src/types";
import { createRojoProject } from "./helpers";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("operation service", () => {
  it("runs an edit through approval and stores history without invoking real Codex", async () => {
    const root = await createRojoProject();
    const data = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-operation-data-"));
    roots.push(root, data);
    const codex = {
      run: async (_prompt: string, options: CodexRunOptions): Promise<CodexRunResult> => {
        await fs.writeFile(path.join(options.cwd, "src", "ServerScriptService", "Main.server.lua"), "print(\"after\")\n");
        return { exitCode: 0, invoked: true, cancelled: false, stdout: "done", stderr: "" };
      },
    };
    const service = new OperationService({ codexRunner: codex, historyService: new HistoryService(data) });

    const record = await service.run({ root, task: "generate", request: "change it" });
    expect(record.status).toBe("awaiting_approval");
    expect(record.changedFiles).toHaveLength(1);
    await service.accept(record.id);
    expect((await service.history.get(root, record.id))?.status).toBe("accepted");
  });

  it("cancels a running operation and leaves project files unchanged", async () => {
    const root = await createRojoProject();
    const data = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-cancel-data-"));
    roots.push(root, data);
    const file = path.join(root, "src", "ServerScriptService", "Main.server.lua");
    const codex = {
      run: async (_prompt: string, options: CodexRunOptions): Promise<CodexRunResult> => {
        await fs.writeFile(file, "partial\n");
        if (!options.signal?.aborted) {
          await new Promise<void>((resolve) => options.signal?.addEventListener("abort", () => resolve(), { once: true }));
        }
        return { exitCode: 1, invoked: true, cancelled: true, stdout: "", stderr: "" };
      },
    };
    const service = new OperationService({ codexRunner: codex, historyService: new HistoryService(data) });
    const record = service.begin({ root, task: "fix", request: "cancel me" });
    await new Promise((resolve) => setTimeout(resolve, 30));
    await service.cancel(record.id);
    const completed = await service.wait(record.id);

    expect(completed.status).toBe("cancelled");
    expect(await fs.readFile(file, "utf8")).toBe("print(\"before\")\n");
  });

  it("rejects a second active operation for the same project", async () => {
    const root = await createRojoProject();
    const data = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-lock-data-"));
    roots.push(root, data);
    const codex = {
      run: async (_prompt: string, options: CodexRunOptions): Promise<CodexRunResult> => {
        if (!options.signal?.aborted) {
          await new Promise<void>((resolve) => options.signal?.addEventListener("abort", () => resolve(), { once: true }));
        }
        return { exitCode: 1, invoked: true, cancelled: true, stdout: "", stderr: "" };
      },
    };
    const service = new OperationService({ codexRunner: codex, historyService: new HistoryService(data) });
    const first = service.begin({ root, task: "plan", request: "first" });
    expect(() => service.begin({ root, task: "plan", request: "second" })).toThrow("already active");
    await service.cancel(first.id);
    await service.wait(first.id);
  });

  it("runs static safety checks during standalone validation", async () => {
    const root = await createRojoProject();
    const data = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-validate-data-"));
    roots.push(root, data);
    await fs.writeFile(
      path.join(root, "src", "ServerScriptService", "Main.server.lua"),
      "local player = Players.LocalPlayer\n",
    );
    const service = new OperationService({ historyService: new HistoryService(data) });
    const report = await service.validate(root);
    expect(report.safetyReport.blocked).toBe(true);
  });
});
