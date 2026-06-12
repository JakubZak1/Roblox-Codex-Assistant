import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_CONFIG } from "../src/configService";
import { AssistantConfig, OperationRecord } from "../src/types";

export async function createRojoProject(config: AssistantConfig = disabledValidationConfig()): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-test-"));
  await fs.mkdir(path.join(root, "src", "ServerScriptService"), { recursive: true });
  await fs.writeFile(path.join(root, "default.project.json"), JSON.stringify({
    name: "TestProject",
    tree: {
      $className: "DataModel",
      ServerScriptService: { $path: "src/ServerScriptService" },
    },
  }));
  await fs.writeFile(path.join(root, "src", "ServerScriptService", "Main.server.lua"), "print(\"before\")\n");
  await fs.writeFile(path.join(root, "roblox-codex-assistant.json"), JSON.stringify(config));
  return root;
}

export function disabledValidationConfig(): AssistantConfig {
  return {
    ...structuredClone(DEFAULT_CONFIG),
    validation: { rojoBuild: "disabled", selene: "disabled", stylua: "disabled" },
  };
}

export function operationRecord(root: string): OperationRecord {
  const now = new Date().toISOString();
  return {
    id: "test-operation",
    projectRoot: root,
    projectHash: "test-project",
    task: "generate",
    request: "test",
    status: "awaiting_approval",
    startedAt: now,
    updatedAt: now,
    changedFiles: [],
    files: [],
    diff: "",
    safetyReport: { findings: [], blocked: false },
    validationReport: { results: [], blocked: false },
  };
}
