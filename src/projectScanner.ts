import { promises as fs } from "node:fs";
import path from "node:path";
import { DEFAULT_CONFIG } from "./configService";
import {
  AssistantConfig,
  ImportantFolder,
  ProjectFileSummary,
  RojoProjectInfo,
} from "./types";

const IGNORED_DIRECTORIES = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".vscode",
  ".idea",
]);

const USEFUL_EXTENSIONS = new Set([".lua", ".luau", ".json", ".toml", ".md"]);
const IMPORTANT_FOLDER_NAMES = [
  "ServerScriptService",
  "StarterPlayerScripts",
  "ReplicatedStorage",
  "StarterGui",
  "Workspace",
];

const MAX_FILES = 250;
const MAX_FILE_PREVIEW_BYTES = 1_500;
const MAX_PREVIEW_SOURCE_FILE_BYTES = 128_000;
const MAX_TOTAL_PREVIEW_CHARS = 24_000;
const MAX_PROJECT_FILE_CHARS = 6_000;
const MAX_SUMMARY_CHARS = 40_000;

export class ProjectScanner {
  async scan(root: string, config?: AssistantConfig): Promise<RojoProjectInfo> {
    const effectiveConfig = config ?? DEFAULT_CONFIG;
    const projectFilePath = path.join(root, "default.project.json");
    const warnings: string[] = [];
    let projectFilePreview: string | undefined;
    let isRojoProject = false;

    try {
      const raw = await fs.readFile(projectFilePath, "utf8");
      JSON.parse(raw);
      projectFilePreview = truncate(raw, MAX_PROJECT_FILE_CHARS);
      isRojoProject = true;
    } catch (error) {
      if (isMissingFileError(error)) {
        warnings.push("default.project.json was not found in the current directory.");
      } else {
        warnings.push(`default.project.json could not be parsed: ${errorMessage(error)}`);
      }
    }

    const files: ProjectFileSummary[] = [];
    for (const sourceDirectory of effectiveConfig.sourceDirectories) {
      files.push(...await this.scanSourceFiles(
        path.join(root, sourceDirectory),
        root,
        warnings,
        new Set(effectiveConfig.allowedExtensions),
        new Set(effectiveConfig.ignoredPaths),
      ));
    }
    const importantFolders = this.detectImportantFolders(files, projectFilePreview ?? "");
    const summary = this.buildSummary(files, importantFolders, projectFilePreview);

    return {
      root,
      isRojoProject,
      projectFilePath: isRojoProject ? projectFilePath : undefined,
      projectFilePreview,
      files,
      importantFolders,
      warnings,
      summary,
    };
  }

  private async scanSourceFiles(
    srcPath: string,
    root: string,
    warnings: string[],
    allowedExtensions: Set<string>,
    ignoredPaths: Set<string>,
  ): Promise<ProjectFileSummary[]> {
    const files: ProjectFileSummary[] = [];
    let totalPreviewChars = 0;

    const visit = async (directory: string): Promise<void> => {
      if (files.length >= MAX_FILES) {
        return;
      }

      let entries;
      try {
        entries = await fs.readdir(directory, { withFileTypes: true });
      } catch (error) {
        if (directory === srcPath && isMissingFileError(error)) {
          warnings.push("The project has no src/ directory.");
          return;
        }
        warnings.push(`Could not scan ${relativePath(root, directory)}: ${errorMessage(error)}`);
        return;
      }

      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (files.length >= MAX_FILES) {
          break;
        }
        if (IGNORED_DIRECTORIES.has(entry.name)) {
          continue;
        }

        const absolutePath = path.join(directory, entry.name);
        const relative = relativePath(root, absolutePath);
        if ([...ignoredPaths].some((ignored) => relative === ignored || relative.startsWith(`${ignored}/`))) {
          continue;
        }
        if (entry.isDirectory()) {
          await visit(absolutePath);
          continue;
        }
        if (!entry.isFile() || !allowedExtensions.has(path.extname(entry.name).toLowerCase())) {
          continue;
        }

        const stat = await fs.stat(absolutePath);
        let preview: string | undefined;
        let truncated = stat.size > MAX_FILE_PREVIEW_BYTES;

        if (
          totalPreviewChars < MAX_TOTAL_PREVIEW_CHARS
          && stat.size <= MAX_PREVIEW_SOURCE_FILE_BYTES
        ) {
          const raw = await fs.readFile(absolutePath, "utf8");
          const remaining = MAX_TOTAL_PREVIEW_CHARS - totalPreviewChars;
          preview = truncate(raw, Math.min(MAX_FILE_PREVIEW_BYTES, remaining));
          truncated ||= preview.length < raw.length;
          totalPreviewChars += preview.length;
        } else if (stat.size > MAX_PREVIEW_SOURCE_FILE_BYTES) {
          truncated = true;
        }

        files.push({
          path: relativePath(root, absolutePath),
          size: stat.size,
          preview,
          truncated,
        });
      }
    };

    await visit(srcPath);
    if (files.length >= MAX_FILES) {
      warnings.push(`Source scan stopped after ${MAX_FILES} useful files.`);
    }
    return files;
  }

  private detectImportantFolders(
    files: ProjectFileSummary[],
    projectFilePreview: string,
  ): ImportantFolder[] {
    return IMPORTANT_FOLDER_NAMES.map((name) => {
      const matchingPaths = files
        .map((file) => file.path)
        .filter((filePath) => filePath.split("/").includes(name));
      return {
        name,
        detected: matchingPaths.length > 0 || projectFilePreview.includes(`"${name}"`),
        paths: matchingPaths.slice(0, 5),
      };
    });
  }

  private buildSummary(
    files: ProjectFileSummary[],
    importantFolders: ImportantFolder[],
    projectFilePreview?: string,
  ): string {
    const lines = [
      "Rojo configuration:",
      projectFilePreview ?? "(default.project.json unavailable)",
      "",
      "Important Roblox folders:",
      ...importantFolders.map((folder) => `- ${folder.name}: ${folder.detected ? "detected" : "not detected"}`),
      "",
      `Useful files under src/ (${files.length}):`,
      ...files.map((file) => `- ${file.path} (${file.size} bytes)`),
    ];

    const previewFiles = files.filter((file) => file.preview);
    if (previewFiles.length > 0) {
      lines.push("", "Selected compact file previews:");
      for (const file of previewFiles) {
        lines.push(`--- ${file.path}${file.truncated ? " (truncated)" : ""} ---`);
        lines.push(file.preview ?? "");
      }
    }

    return truncate(lines.join("\n"), MAX_SUMMARY_CHARS);
  }
}

function truncate(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }
  return `${value.slice(0, Math.max(0, maxChars - 16))}\n... truncated`;
}

function relativePath(root: string, absolutePath: string): string {
  return path.relative(root, absolutePath).split(path.sep).join("/");
}

function isMissingFileError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
