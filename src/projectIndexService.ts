import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { HistoryService } from "./historyService";
import {
  AssistantConfig,
  ContextSelection,
  ProjectIndex,
  ProjectIndexEntry,
  RelatedFile,
  RojoProjectInfo,
  ScriptKind,
} from "./types";

const INDEX_VERSION = 1;
const MAX_INDEX_FILE_BYTES = 250_000;
const MAX_SELECTED_FILES = 20;
const MAX_CONTEXT_CHARS = 42_000;
const MAX_SELECTED_PREVIEW_CHARS = 4_000;
const STOP_WORDS = new Set([
  "a", "an", "and", "add", "dla", "do", "feature", "fix", "i", "in", "jak", "na",
  "of", "oraz", "system", "the", "to", "w", "with", "z",
]);

export class ProjectIndexService {
  constructor(private readonly history = new HistoryService()) {}

  async select(
    root: string,
    config: AssistantConfig,
    project: RojoProjectInfo,
    query: string,
  ): Promise<ContextSelection> {
    const { index, cacheHits, cacheMisses } = await this.build(root, config, project);
    const queryTokens = tokens(query);
    const relatedFiles = rank(index.entries, queryTokens).slice(0, MAX_SELECTED_FILES);
    const selected = relatedFiles
      .map((related) => index.entries.find((entry) => entry.path === related.path))
      .filter((entry): entry is ProjectIndexEntry => Boolean(entry));
    const memory = await this.history.projectMemory(root);
    const lines = [
      "Rojo configuration:",
      project.projectFilePreview ?? "(default.project.json unavailable)",
      "",
      "Project map:",
      ...index.entries.map((entry) => [
        `- ${entry.path} [${entry.scriptKind}]`,
        entry.services.length ? ` services=${entry.services.join(",")}` : "",
        entry.remotes.length ? ` remotes=${entry.remotes.join(",")}` : "",
        entry.requires.length ? ` requires=${entry.requires.join(",")}` : "",
      ].join("")),
    ];
    if (memory.length > 0) {
      lines.push("", "Recent accepted project memory:");
      for (const entry of memory.slice(0, 8)) {
        lines.push(`- ${entry.task}: ${entry.request} => ${entry.summary}`);
      }
    }
    if (selected.length > 0) {
      lines.push("", "Selected relevant file previews:");
      for (const entry of selected) {
        lines.push(`--- ${entry.path} ---`, entry.preview);
      }
    }
    const summary = truncate(lines.join("\n"), MAX_CONTEXT_CHARS);
    return {
      summary,
      relatedFiles,
      stats: {
        selectedFileCount: selected.length,
        totalCharacters: summary.length,
        cacheHits,
        cacheMisses,
      },
    };
  }

  async build(
    root: string,
    _config: AssistantConfig,
    project: RojoProjectInfo,
  ): Promise<{ index: ProjectIndex; cacheHits: number; cacheMisses: number }> {
    const cachePath = path.join(this.history.projectDataDirectory(root), "project-index.json");
    const previous = await readIndex(cachePath);
    const previousByPath = new Map(previous?.entries.map((entry) => [entry.path, entry]) ?? []);
    const entries: ProjectIndexEntry[] = [];
    let cacheHits = 0;
    let cacheMisses = 0;

    for (const file of project.files) {
      const absolutePath = path.resolve(root, file.path);
      const stat = await fs.stat(absolutePath);
      const cached = previousByPath.get(file.path);
      if (cached?.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
        entries.push(cached);
        cacheHits += 1;
        continue;
      }
      const content = file.size <= MAX_INDEX_FILE_BYTES ? await fs.readFile(absolutePath, "utf8") : "";
      const hash = createHash("sha256").update(content || `${file.path}:${file.size}:${stat.mtimeMs}`).digest("hex");
      entries.push(indexEntry(file.path, file.size, stat.mtimeMs, hash, content));
      cacheMisses += 1;
    }

    const index: ProjectIndex = {
      version: INDEX_VERSION,
      generatedAt: new Date().toISOString(),
      entries,
    };
    await fs.mkdir(path.dirname(cachePath), { recursive: true });
    await fs.writeFile(cachePath, `${JSON.stringify(index, null, 2)}\n`, "utf8");
    return { index, cacheHits, cacheMisses };
  }
}

function indexEntry(filePath: string, size: number, mtimeMs: number, hash: string, content: string): ProjectIndexEntry {
  const serviceMatches = [...content.matchAll(/GetService\s*\(\s*["']([^"']+)["']\s*\)/g)].map((match) => match[1]);
  const requireMatches = [...content.matchAll(/\brequire\s*\(\s*([^)]+)\)/g)].map((match) => match[1].trim().slice(0, 120));
  const remoteMatches = [
    ...content.matchAll(/(?:RemoteEvent|RemoteFunction|OnServerEvent|OnClientEvent|FireServer|FireClient|InvokeServer)/g),
  ].map((match) => match[0]);
  return {
    path: filePath,
    hash,
    size,
    mtimeMs,
    scriptKind: scriptKind(filePath),
    services: unique(serviceMatches),
    requires: unique(requireMatches),
    remotes: unique(remoteMatches),
    keywords: unique(tokens(`${filePath} ${content.slice(0, 12_000)}`)).slice(0, 120),
    preview: truncate(content, MAX_SELECTED_PREVIEW_CHARS),
  };
}

function rank(entries: ProjectIndexEntry[], queryTokens: string[]): RelatedFile[] {
  return entries.map((entry) => {
    const pathTokens = tokens(entry.path);
    const matches = queryTokens.filter((token) => entry.keywords.includes(token) || pathTokens.includes(token));
    let score = matches.length * 8;
    score += queryTokens.filter((token) => entry.path.toLowerCase().includes(token)).length * 10;
    score += queryTokens.filter((token) => entry.services.some((service) => service.toLowerCase().includes(token))).length * 4;
    score += queryTokens.filter((token) => entry.remotes.some((remote) => remote.toLowerCase().includes(token))).length * 3;
    if (score === 0 && entries.length <= MAX_SELECTED_FILES) {
      score = 1;
    }
    const reason = matches.length > 0
      ? `Matched: ${unique(matches).slice(0, 5).join(", ")}`
      : `Project map fallback (${entry.scriptKind})`;
    return { path: entry.path, score, reason };
  }).filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
}

function scriptKind(filePath: string): ScriptKind {
  if (/\.server\.(?:lua|luau)$/i.test(filePath) || filePath.includes("/ServerScriptService/")) {
    return "server";
  }
  if (/\.client\.(?:lua|luau)$/i.test(filePath) || filePath.includes("/StarterPlayerScripts/")) {
    return "client";
  }
  if (/\.(?:lua|luau)$/i.test(filePath)) {
    return "module";
  }
  return "other";
}

function tokens(value: string): string[] {
  return unique((value.toLowerCase().match(/[a-z0-9_]{2,}/g) ?? []).filter((token) => !STOP_WORDS.has(token)));
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function truncate(value: string, maxChars: number): string {
  return value.length <= maxChars ? value : `${value.slice(0, Math.max(0, maxChars - 16))}\n... truncated`;
}

async function readIndex(filePath: string): Promise<ProjectIndex | undefined> {
  try {
    const parsed = JSON.parse(await fs.readFile(filePath, "utf8")) as ProjectIndex;
    return parsed.version === INDEX_VERSION ? parsed : undefined;
  } catch {
    return undefined;
  }
}
