import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCommand } from "./utils/shell";

const PLUGIN_FILE_NAME = "RobloxCodexAssistant.rbxm";

export interface PluginStatus {
  installed: boolean;
  path: string;
}

export class PluginService {
  constructor(
    private readonly packageRoot = path.resolve(__dirname, ".."),
    private readonly destinationOverride?: string,
  ) {}

  async status(): Promise<PluginStatus> {
    const destination = this.destination();
    return { installed: await exists(destination), path: destination };
  }

  async install(): Promise<PluginStatus> {
    if (process.platform !== "win32") {
      throw new Error("Plugin installation is currently supported only on Windows.");
    }
    const source = await this.ensureBundle();
    const destination = this.destination();
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(source, destination);
    return { installed: true, path: destination };
  }

  async uninstall(): Promise<PluginStatus> {
    const destination = this.destination();
    await fs.rm(destination, { force: true });
    return { installed: false, path: destination };
  }

  private destination(): string {
    if (this.destinationOverride) {
      return this.destinationOverride;
    }
    const localAppData = process.env.LOCALAPPDATA;
    if (!localAppData) {
      throw new Error("LOCALAPPDATA is unavailable; cannot locate the Roblox Studio plugins directory.");
    }
    return path.join(localAppData, "Roblox", "Plugins", PLUGIN_FILE_NAME);
  }

  private async ensureBundle(): Promise<string> {
    const bundled = path.join(this.packageRoot, "roblox-plugin", PLUGIN_FILE_NAME);
    if (await exists(bundled)) {
      return bundled;
    }
    const project = path.join(this.packageRoot, "roblox-plugin", "default.project.json");
    if (!await exists(project)) {
      throw new Error("The bundled plugin project is missing.");
    }
    const output = path.join(await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-plugin-")), PLUGIN_FILE_NAME);
    const result = await runCommand("rojo", ["build", project, "-o", output], { cwd: this.packageRoot });
    if (result.exitCode !== 0) {
      throw new Error(result.stderr.trim() || result.stdout.trim() || "rojo build failed");
    }
    return output;
  }
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}
