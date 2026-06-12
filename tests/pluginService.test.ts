import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PluginService } from "../src/pluginService";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("plugin service", () => {
  it("installs, reports, updates, and removes only the managed plugin file", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-plugin-package-"));
    const destinationRoot = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-plugin-destination-"));
    roots.push(root, destinationRoot);
    const bundle = path.join(root, "roblox-plugin", "RobloxCodexAssistant.rbxm");
    const destination = path.join(destinationRoot, "RobloxCodexAssistant.rbxm");
    await fs.mkdir(path.dirname(bundle), { recursive: true });
    await fs.writeFile(bundle, "plugin-v1");
    const service = new PluginService(root, destination);

    expect((await service.status()).installed).toBe(false);
    await service.install();
    expect(await fs.readFile(destination, "utf8")).toBe("plugin-v1");
    await fs.writeFile(bundle, "plugin-v2");
    await service.install();
    expect(await fs.readFile(destination, "utf8")).toBe("plugin-v2");
    await service.uninstall();
    expect((await service.status()).installed).toBe(false);
  });
});
