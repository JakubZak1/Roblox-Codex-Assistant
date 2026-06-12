import path from "node:path";
import { AssistantConfig, ChangeSet, SafetyFinding, SafetyReport } from "./types";

const PROTECTED_FILES = new Set([
  "package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
  "roblox-codex-assistant.json",
]);

export class SafetyChecker {
  check(diff: string, changes: ChangeSet, config: AssistantConfig, managedPaths: string[] = []): SafetyReport {
    const findings: SafetyFinding[] = [];
    const addedText = addedDiffText(diff);
    if (diff.length > 2_000_000) {
      findings.push(block("The proposed diff exceeds the 2 MB safety review limit."));
    }

    for (const file of changes.files) {
      const normalized = file.path.replaceAll("\\", "/");
      const managed = managedPaths.some((managedPath) =>
        normalized === managedPath || normalized.startsWith(`${managedPath}/`));
      if (!managed && !config.sourceDirectories.some((source) => normalized === source || normalized.startsWith(`${source}/`))) {
        findings.push(block("Codex changed a file outside configured source directories.", file.path));
      }
      if (!managed && config.ignoredPaths.some((ignored) => normalized === ignored || normalized.startsWith(`${ignored}/`))) {
        findings.push(block("Codex changed a configured ignored path.", file.path));
      }
      if (!managed && !config.allowedExtensions.includes(path.extname(normalized).toLowerCase())) {
        findings.push(block("Codex changed a file type outside the allowed text project formats.", file.path));
      }
      if (PROTECTED_FILES.has(normalized) || PROTECTED_FILES.has(path.basename(normalized))) {
        findings.push(block("Codex changed a protected package or assistant configuration file.", file.path));
      }
      if (isServerScript(normalized) && /\bPlayers\.LocalPlayer\b|\bLocalPlayer\b/.test(fileAddedText(diff, normalized))) {
        findings.push(block("A server script added LocalPlayer usage.", file.path));
      }
      if (isClientScript(normalized) && criticalClientPattern(fileAddedText(diff, normalized))) {
        findings.push(warning("Client code appears to contain gameplay-critical state changes; verify server authority.", file.path));
      }
      if (/\.(?:rbxm|rbxmx|png|jpg|jpeg|gif|exe|dll|zip)$/i.test(normalized)) {
        findings.push(block("Codex changed a binary or unsupported asset file.", file.path));
      }
    }

    const deletedFiles = changes.files.filter((file) => file.status === "deleted");
    if (deletedFiles.length > config.safety.maxDeletedFiles) {
      findings.push(block(
        `Codex deleted ${deletedFiles.length} files, exceeding the configured limit of ${config.safety.maxDeletedFiles}.`,
      ));
    }

    addPattern(findings, addedText, /\bloadstring\s*\(/i, "block", "Added loadstring usage.");
    addPattern(
      findings,
      addedText,
      /\brequire\s*\(\s*(?:\d[\d_]*|["']rbxassetid:\/\/\d+["'])\s*\)/i,
      "block",
      "Added a suspicious require call with a numeric asset ID.",
    );
    addPattern(
      findings,
      addedText,
      /(?:\\x[0-9a-f]{2}){8,}|[A-Za-z0-9+/]{120,}={0,2}|string\.char\s*\(\s*(?:\d+\s*,\s*){12,}/i,
      "block",
      "Added a potentially obfuscated string or encoded payload.",
    );
    if (config.safety.warnOnHttpService) {
      addPattern(findings, addedText, /\bHttpService\b/i, "warning", "Added HttpService usage.");
    }
    if (config.safety.warnOnMarketplaceService) {
      addPattern(findings, addedText, /\bMarketplaceService\b/i, "warning", "Added MarketplaceService usage.");
    }
    addPattern(
      findings,
      addedText,
      /\.OnServerEvent\s*:\s*Connect[\s\S]{0,240}(?!typeof|IsA|FindFirstChild|UserId|Magnitude)/i,
      "warning",
      "A RemoteEvent server handler may not validate client input.",
    );

    const unique = deduplicate(findings);
    return { findings: unique, blocked: unique.some((finding) => finding.severity === "block") };
  }
}

function addedDiffText(diff: string): string {
  return diff.split(/\r?\n/)
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
    .map((line) => line.slice(1))
    .join("\n");
}

function fileAddedText(diff: string, filePath: string): string {
  const normalized = filePath.replaceAll("\\", "/");
  const sections = diff.split(/^diff --/m);
  const section = sections.find((item) => item.replaceAll("\\", "/").includes(normalized));
  return section ? addedDiffText(section) : "";
}

function isServerScript(filePath: string): boolean {
  return /\.server\.(?:lua|luau)$/i.test(filePath) || filePath.includes("/ServerScriptService/");
}

function isClientScript(filePath: string): boolean {
  return /\.client\.(?:lua|luau)$/i.test(filePath) || filePath.includes("/StarterPlayerScripts/");
}

function criticalClientPattern(text: string): boolean {
  return /\b(?:leaderstats|DataStoreService|SetAsync|UpdateAsync|TakeDamage|Health\s*=|WalkSpeed\s*=)\b/i.test(text);
}

function addPattern(
  findings: SafetyFinding[],
  text: string,
  pattern: RegExp,
  severity: SafetyFinding["severity"],
  message: string,
): void {
  if (pattern.test(text)) {
    findings.push({ severity, message });
  }
}

function block(message: string, file?: string): SafetyFinding {
  return { severity: "block", message, file };
}

function warning(message: string, file?: string): SafetyFinding {
  return { severity: "warning", message, file };
}

function deduplicate(findings: SafetyFinding[]): SafetyFinding[] {
  const seen = new Set<string>();
  return findings.filter((finding) => {
    const key = `${finding.severity}:${finding.file ?? ""}:${finding.message}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}
