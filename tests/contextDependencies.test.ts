import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigService } from "../src/configService";
import { DependencyService } from "../src/dependencyService";
import { HistoryService } from "../src/historyService";
import { OperationService } from "../src/operationService";
import { ProjectIndexService } from "../src/projectIndexService";
import { ProjectScanner } from "../src/projectScanner";
import { CodexRunOptions, CodexRunResult, DependencyProposal } from "../src/types";
import { createRojoProject } from "./helpers";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("focused context and curated dependencies", () => {
  it("caches project index entries and refreshes changed files", async () => {
    const root = await createRojoProject();
    const data = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-index-data-"));
    roots.push(root, data);
    const config = await new ConfigService().load(root);
    const scanner = new ProjectScanner();
    const index = new ProjectIndexService(new HistoryService(data));

    const first = await index.select(root, config, await scanner.scan(root, config), "main server");
    const second = await index.select(root, config, await scanner.scan(root, config), "main server");
    expect(first.stats.cacheMisses).toBeGreaterThan(0);
    expect(second.stats.cacheHits).toBeGreaterThan(0);

    await fs.writeFile(path.join(root, "src", "ServerScriptService", "Main.server.lua"), "print(\"changed\")\n");
    const third = await index.select(root, config, await scanner.scan(root, config), "main server");
    expect(third.stats.cacheMisses).toBeGreaterThan(0);
    expect(third.relatedFiles[0]?.path).toContain("Main.server.lua");
  });

  it("configures Wally with structured files and only proposes curated packages", async () => {
    const root = await createRojoProject();
    roots.push(root);
    const service = new DependencyService();
    await service.initialize(root);

    expect(await fs.readFile(path.join(root, "wally.toml"), "utf8")).toContain("[dependencies]");
    const project = JSON.parse(await fs.readFile(path.join(root, "default.project.json"), "utf8")) as {
      tree: { ReplicatedStorage: { Packages: { $path: string } } };
    };
    expect(project.tree.ReplicatedStorage.Packages.$path).toBe("Packages");
    expect(await fs.stat(path.join(root, "Packages", ".gitkeep"))).toBeDefined();
    expect(service.catalog().some((item) => item.package.toLowerCase().includes("knit"))).toBe(false);
    expect((await service.propose(root, "add an admin command console", await new ConfigService().load(root)))?.package)
      .toBe("evaera/cmdr");
    await expect(service.install(root, {
      alias: "Bad",
      package: "unknown/bad",
      version: "1.0.0",
      reason: "bad",
      requiresSetup: false,
      status: "approved",
    })).rejects.toThrow("not in the curated catalog");
  });

  it("explains a feature in read-only mode using related files", async () => {
    const root = await createRojoProject();
    const data = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-feature-data-"));
    roots.push(root, data);
    let prompt = "";
    const codex = {
      run: async (value: string, options: CodexRunOptions): Promise<CodexRunResult> => {
        prompt = value;
        expect(options.readOnly).toBe(true);
        return { exitCode: 0, invoked: true, cancelled: false, stdout: "feature explanation", stderr: "" };
      },
    };
    const service = new OperationService({ codexRunner: codex, historyService: new HistoryService(data) });
    const record = await service.run({ root, task: "explain_feature", request: "main server feature" });

    expect(record.status).toBe("accepted");
    expect(record.changedFiles).toHaveLength(0);
    expect(record.relatedFiles?.some((file) => file.path.includes("Main.server.lua"))).toBe(true);
    expect(prompt).toContain("feature-explanation-only");
  });

  it("waits for dependency approval before editing and includes it in final review", async () => {
    const root = await createRojoProject();
    const data = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-dependency-data-"));
    roots.push(root, data);
    const proposal: DependencyProposal = {
      alias: "Promise",
      package: "evaera/promise",
      version: "3.1.0",
      reason: "Use a curated async utility.",
      requiresSetup: true,
      status: "proposed",
    };
    class FakeDependencies extends DependencyService {
      override async propose(): Promise<DependencyProposal> {
        return structuredClone(proposal);
      }
      override async install(projectRoot: string): Promise<void> {
        await fs.writeFile(path.join(projectRoot, "wally.toml"), "[dependencies]\nPromise = \"evaera/promise@3.1.0\"\n");
        await fs.mkdir(path.join(projectRoot, "Packages"), { recursive: true });
        await fs.writeFile(path.join(projectRoot, "Packages", "Promise.lua"), "return {}\n");
      }
      override managedPaths(): string[] {
        return ["wally.toml", "Packages"];
      }
    }
    const codex = {
      run: async (_prompt: string, options: CodexRunOptions): Promise<CodexRunResult> => {
        await fs.writeFile(path.join(options.cwd, "src", "ServerScriptService", "Main.server.lua"), "print(\"after\")\n");
        return { exitCode: 0, invoked: true, cancelled: false, stdout: "done", stderr: "" };
      },
    };
    const service = new OperationService({
      codexRunner: codex,
      dependencyService: new FakeDependencies(),
      historyService: new HistoryService(data),
    });
    const started = service.begin({ root, task: "generate", request: "use promise" });
    const gated = await service.wait(started.id);
    expect(gated.status).toBe("awaiting_dependency_approval");
    expect(await fs.readFile(path.join(root, "src", "ServerScriptService", "Main.server.lua"), "utf8")).toContain("before");

    await service.approveDependency(started.id);
    const reviewed = await service.wait(started.id);
    expect(reviewed.status).toBe("awaiting_approval");
    expect(reviewed.changedFiles.map((file) => file.path)).toContain("wally.toml");
    await service.accept(started.id);
    await service.history.revert(root, started.id);
    await expect(fs.access(path.join(root, "wally.toml"))).rejects.toThrow();
    await expect(fs.access(path.join(root, "Packages"))).rejects.toThrow();
  });
});
