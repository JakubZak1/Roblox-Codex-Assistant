import { promises as fs } from "node:fs";
import path from "node:path";
import {
  AssistantConfig,
  CuratedPackage,
  DependencyProposal,
  DependencyStatus,
} from "./types";
import { commandVersion, runCommand } from "./utils/shell";

export const CURATED_PACKAGES: CuratedPackage[] = [
  {
    alias: "Promise",
    package: "evaera/promise",
    version: "3.1.0",
    description: "Composable asynchronous operations for Luau.",
    keywords: ["async", "asynchronous", "promise", "obietnica"],
  },
  {
    alias: "Signal",
    package: "sleitnick/signal",
    version: "1.5.0",
    description: "Typed event signal implementation.",
    keywords: ["custom event", "event signal", "signal", "sygnal"],
  },
  {
    alias: "Trove",
    package: "sleitnick/trove",
    version: "1.1.0",
    description: "Lifecycle and connection cleanup utility.",
    keywords: ["cleanup", "clean up", "connection cleanup", "sprzatanie"],
  },
  {
    alias: "Cmdr",
    package: "evaera/cmdr",
    version: "1.8.5",
    description: "Extensible command console for Roblox.",
    keywords: ["admin command", "command console", "komendy admin", "console command"],
  },
  {
    alias: "TestEZ",
    package: "roblox/testez",
    version: "0.4.1",
    description: "BDD-style test and assertion library for Roblox.",
    keywords: ["unit test", "testez", "automated test", "test jednostkowy"],
  },
];

const MANAGED_PATHS = ["wally.toml", "wally.lock", "default.project.json", "Packages"];

export class DependencyService {
  catalog(): CuratedPackage[] {
    return structuredClone(CURATED_PACKAGES);
  }

  managedPaths(): string[] {
    return [...MANAGED_PATHS];
  }

  async status(root: string): Promise<DependencyStatus> {
    const manifestPath = path.join(root, "wally.toml");
    const projectPath = path.join(root, "default.project.json");
    const manifest = await readToml(manifestPath);
    const project = await readJson(projectPath);
    return {
      wallyAvailable: (await commandVersion("wally", ["--version"], root))?.exitCode === 0,
      manifestExists: Boolean(manifest),
      lockfileExists: await exists(path.join(root, "wally.lock")),
      packagesMappingExists: hasPackagesMapping(project),
      installedPackages: installedPackages(manifest),
    };
  }

  async propose(root: string, request: string, config: AssistantConfig): Promise<DependencyProposal | undefined> {
    if (!config.dependencies.wally.enabled) {
      return undefined;
    }
    const normalized = request.toLowerCase();
    const selected = CURATED_PACKAGES.find((item) => item.keywords.some((keyword) => normalized.includes(keyword)));
    if (!selected) {
      return undefined;
    }
    const status = await this.status(root);
    if (status.installedPackages.includes(`${selected.package}@${selected.version}`)) {
      return undefined;
    }
    return {
      alias: selected.alias,
      package: selected.package,
      version: selected.version,
      reason: `${selected.description} It matches this request and avoids reimplementing a maintained utility.`,
      requiresSetup: !status.manifestExists || !status.packagesMappingExists,
      status: "proposed",
    };
  }

  async initialize(root: string): Promise<void> {
    const manifestPath = path.join(root, "wally.toml");
    if (!await exists(manifestPath)) {
      const projectName = safePackageName(path.basename(root));
      const manifest = {
        package: {
          name: `local/${projectName}`,
          description: "Local Roblox game dependencies",
          version: "0.1.0",
          realm: "shared",
          registry: "https://github.com/UpliftGames/wally-index",
          private: true,
        },
        dependencies: {},
      };
      await fs.writeFile(manifestPath, await stringifyToml(manifest), "utf8");
    }
    const projectPath = path.join(root, "default.project.json");
    const project = await readJson(projectPath);
    if (!project) {
      throw new Error("A valid default.project.json is required before configuring Wally.");
    }
    ensurePackagesMapping(project);
    await fs.writeFile(projectPath, `${JSON.stringify(project, null, 2)}\n`, "utf8");
    const packagesDirectory = path.join(root, "Packages");
    await fs.mkdir(packagesDirectory, { recursive: true });
    const keepFile = path.join(packagesDirectory, ".gitkeep");
    if (!await exists(keepFile)) {
      await fs.writeFile(keepFile, "", "utf8");
    }
  }

  async install(root: string, proposal: DependencyProposal): Promise<void> {
    const curated = CURATED_PACKAGES.find((item) =>
      item.alias === proposal.alias
      && item.package === proposal.package
      && item.version === proposal.version);
    if (!curated) {
      throw new Error(`Package is not in the curated catalog: ${proposal.package}@${proposal.version}`);
    }
    const status = await this.status(root);
    if (!status.wallyAvailable) {
      throw new Error("Wally is required for dependency installation but is not available in this project.");
    }
    await this.initialize(root);
    const manifestPath = path.join(root, "wally.toml");
    const manifest = await readToml(manifestPath) ?? {};
    const dependencies = objectValue(manifest.dependencies);
    dependencies[curated.alias] = `${curated.package}@${curated.version}`;
    manifest.dependencies = dependencies;
    await fs.writeFile(manifestPath, await stringifyToml(manifest), "utf8");
    const result = await runCommand("wally", ["install"], { cwd: root });
    if (result.exitCode !== 0) {
      throw new Error(result.stderr.trim() || result.stdout.trim() || "wally install failed");
    }
  }

  async reconcile(root: string): Promise<void> {
    if (!await exists(path.join(root, "wally.toml"))) {
      return;
    }
    const result = await runCommand("wally", ["install"], { cwd: root });
    if (result.exitCode !== 0) {
      throw new Error(result.stderr.trim() || result.stdout.trim() || "wally install failed during rollback");
    }
  }
}

function ensurePackagesMapping(project: Record<string, unknown>): void {
  const tree = objectValue(project.tree);
  const replicatedStorage = objectValue(tree.ReplicatedStorage);
  if (!replicatedStorage.$path) {
    replicatedStorage.$path = "src/ReplicatedStorage";
  }
  if (!replicatedStorage.Packages) {
    replicatedStorage.Packages = { $path: "Packages" };
  }
  tree.ReplicatedStorage = replicatedStorage;
  project.tree = tree;
}

function hasPackagesMapping(project: Record<string, unknown> | undefined): boolean {
  if (!project) {
    return false;
  }
  const tree = objectValue(project.tree);
  const replicatedStorage = objectValue(tree.ReplicatedStorage);
  const packages = objectValue(replicatedStorage.Packages);
  return packages.$path === "Packages";
}

function installedPackages(manifest: Record<string, unknown> | undefined): string[] {
  if (!manifest) {
    return [];
  }
  return Object.values(objectValue(manifest.dependencies)).filter((value): value is string => typeof value === "string");
}

function objectValue(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

async function readToml(filePath: string): Promise<Record<string, unknown> | undefined> {
  try {
    const { parse } = await import("smol-toml");
    return parse(await fs.readFile(filePath, "utf8")) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

async function stringifyToml(value: Record<string, unknown>): Promise<string> {
  const { stringify } = await import("smol-toml");
  return stringify(value);
}

async function readJson(filePath: string): Promise<Record<string, unknown> | undefined> {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8")) as Record<string, unknown>;
  } catch {
    return undefined;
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

function safePackageName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "game";
}
