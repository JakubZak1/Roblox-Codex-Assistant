import { promises as fs } from "node:fs";
import path from "node:path";
import { AssistantConfig, ValidationRequirement } from "./types";

export const CONFIG_FILE_NAME = "roblox-codex-assistant.json";

export const DEFAULT_CONFIG: AssistantConfig = {
  $schema: "https://github.com/roblox-codex-assistant/roblox-codex-assistant/releases/latest/download/config.schema.json",
  sourceDirectories: ["src"],
  ignoredPaths: ["src/Vendor"],
  allowedExtensions: [".lua", ".luau", ".json", ".toml", ".md"],
  validation: {
    rojoBuild: "required",
    selene: "optional",
    stylua: "optional",
  },
  safety: {
    maxDeletedFiles: 4,
    warnOnHttpService: true,
    warnOnMarketplaceService: true,
  },
  dependencies: {
    wally: {
      enabled: true,
    },
  },
};

export class ConfigService {
  async load(root: string): Promise<AssistantConfig> {
    const filePath = path.join(root, CONFIG_FILE_NAME);
    try {
      const parsed: unknown = JSON.parse(await fs.readFile(filePath, "utf8"));
      return validateConfig(parsed);
    } catch (error) {
      if (isMissingFileError(error)) {
        return structuredClone(DEFAULT_CONFIG);
      }
      throw new Error(`Could not load ${CONFIG_FILE_NAME}: ${errorMessage(error)}`);
    }
  }

  async init(root: string): Promise<{ path: string; created: boolean }> {
    const filePath = path.join(root, CONFIG_FILE_NAME);
    try {
      await fs.access(filePath);
      return { path: filePath, created: false };
    } catch {
      await fs.writeFile(filePath, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`, "utf8");
      return { path: filePath, created: true };
    }
  }
}

function validateConfig(value: unknown): AssistantConfig {
  if (!isObject(value)) {
    throw new Error("configuration must be a JSON object");
  }

  const sourceDirectories = stringArray(value.sourceDirectories, DEFAULT_CONFIG.sourceDirectories);
  const ignoredPaths = stringArray(value.ignoredPaths, DEFAULT_CONFIG.ignoredPaths);
  const allowedExtensions = stringArray(value.allowedExtensions, DEFAULT_CONFIG.allowedExtensions)
    .map((extension) => extension.startsWith(".") ? extension.toLowerCase() : `.${extension.toLowerCase()}`);
  const validation = isObject(value.validation) ? value.validation : {};
  const safety = isObject(value.safety) ? value.safety : {};
  const dependencies = isObject(value.dependencies) ? value.dependencies : {};
  const wally = isObject(dependencies.wally) ? dependencies.wally : {};
  const maxDeletedFiles = numberValue(safety.maxDeletedFiles, DEFAULT_CONFIG.safety.maxDeletedFiles);

  if (sourceDirectories.length === 0) {
    throw new Error("sourceDirectories must include at least one directory");
  }
  if (allowedExtensions.length === 0) {
    throw new Error("allowedExtensions must include at least one extension");
  }
  if (!Number.isInteger(maxDeletedFiles) || maxDeletedFiles < 0 || maxDeletedFiles > 100) {
    throw new Error("safety.maxDeletedFiles must be an integer between 0 and 100");
  }

  return {
    $schema: typeof value.$schema === "string" ? value.$schema : DEFAULT_CONFIG.$schema,
    sourceDirectories: sourceDirectories.map(normalizeRelativePath),
    ignoredPaths: ignoredPaths.map(normalizeRelativePath),
    allowedExtensions,
    validation: {
      rojoBuild: requirement(validation.rojoBuild, DEFAULT_CONFIG.validation.rojoBuild),
      selene: requirement(validation.selene, DEFAULT_CONFIG.validation.selene),
      stylua: requirement(validation.stylua, DEFAULT_CONFIG.validation.stylua),
    },
    safety: {
      maxDeletedFiles,
      warnOnHttpService: booleanValue(safety.warnOnHttpService, DEFAULT_CONFIG.safety.warnOnHttpService),
      warnOnMarketplaceService: booleanValue(
        safety.warnOnMarketplaceService,
        DEFAULT_CONFIG.safety.warnOnMarketplaceService,
      ),
    },
    dependencies: {
      wally: {
        enabled: booleanValue(wally.enabled, DEFAULT_CONFIG.dependencies.wally.enabled),
      },
    },
  };
}

function requirement(value: unknown, fallback: ValidationRequirement): ValidationRequirement {
  return value === "required" || value === "optional" || value === "disabled" ? value : fallback;
}

function stringArray(value: unknown, fallback: string[]): string[] {
  if (value === undefined) {
    return [...fallback];
  }
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string" && entry.trim())) {
    throw new Error("path and extension lists must contain non-empty strings");
  }
  return [...new Set(value)];
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function numberValue(value: unknown, fallback: number): number {
  return typeof value === "number" ? value : fallback;
}

function normalizeRelativePath(value: string): string {
  const normalized = path.posix.normalize(value.replaceAll("\\", "/")).replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (!normalized || normalized === ".." || normalized.startsWith("../") || path.isAbsolute(normalized)) {
    throw new Error(`path must stay inside the project: ${value}`);
  }
  return normalized;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMissingFileError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
