import { promises as fs } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigService, DEFAULT_CONFIG } from "../src/configService";
import { ProjectScanner } from "../src/projectScanner";
import { createRojoProject } from "./helpers";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("configuration and project scanning", () => {
  it("creates and loads a safe project configuration", async () => {
    const root = await createRojoProject();
    roots.push(root);
    await fs.rm(path.join(root, "roblox-codex-assistant.json"));
    const service = new ConfigService();

    expect((await service.init(root)).created).toBe(true);
    expect(await service.load(root)).toEqual(DEFAULT_CONFIG);
  });

  it("rejects paths that escape the project", async () => {
    const root = await createRojoProject();
    roots.push(root);
    await fs.writeFile(path.join(root, "roblox-codex-assistant.json"), JSON.stringify({
      sourceDirectories: ["../outside"],
    }));
    await expect(new ConfigService().load(root)).rejects.toThrow("stay inside");
  });

  it("rejects normalized paths that escape through a nested directory", async () => {
    const root = await createRojoProject();
    roots.push(root);
    await fs.writeFile(path.join(root, "roblox-codex-assistant.json"), JSON.stringify({
      sourceDirectories: ["src/../../outside"],
    }));
    await expect(new ConfigService().load(root)).rejects.toThrow("stay inside");
  });

  it("detects Rojo structure, ignores configured paths, and truncates previews", async () => {
    const root = await createRojoProject();
    roots.push(root);
    await fs.mkdir(path.join(root, "src", "Vendor"), { recursive: true });
    await fs.writeFile(path.join(root, "src", "Vendor", "Ignored.lua"), "return true");
    await fs.writeFile(path.join(root, "src", "ServerScriptService", "Large.lua"), "a".repeat(5_000));
    const config = await new ConfigService().load(root);
    const project = await new ProjectScanner().scan(root, config);

    expect(project.isRojoProject).toBe(true);
    expect(project.files.some((file) => file.path.includes("Ignored.lua"))).toBe(false);
    expect(project.files.find((file) => file.path.endsWith("Large.lua"))?.truncated).toBe(true);
    expect(project.importantFolders.find((folder) => folder.name === "ServerScriptService")?.detected).toBe(true);
  });

  it("reports a directory without default.project.json as not being a Rojo project", async () => {
    const root = await fs.mkdtemp(path.join((await import("node:os")).tmpdir(), "roblox-codex-invalid-"));
    roots.push(root);
    const project = await new ProjectScanner().scan(root, DEFAULT_CONFIG);
    expect(project.isRojoProject).toBe(false);
    expect(project.warnings.some((warning) => warning.includes("default.project.json"))).toBe(true);
  });
});
