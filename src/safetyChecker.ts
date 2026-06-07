import path from "node:path";
import { ChangeSet, SafetyFinding, SafetyReport } from "./types";

const PACKAGE_FILES = new Set([
  "package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
]);

const ALLOWED_EDIT_EXTENSIONS = new Set([".lua", ".luau", ".json", ".toml", ".md"]);

export class SafetyChecker {
  check(diff: string, changes: ChangeSet): SafetyReport {
    const findings: SafetyFinding[] = [];
    const addedText = diff
      .split(/\r?\n/)
      .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
      .map((line) => line.slice(1))
      .join("\n");

    for (const file of changes.files) {
      const normalized = file.path.split(path.sep).join("/");
      if (!(normalized === "src" || normalized.startsWith("src/"))) {
        findings.push({
          severity: "block",
          file: file.path,
          message: "Codex changed a file outside src/.",
        });
      }
      if (!ALLOWED_EDIT_EXTENSIONS.has(path.extname(normalized).toLowerCase())) {
        findings.push({
          severity: "block",
          file: file.path,
          message: "Codex changed a file type outside the allowed text project formats.",
        });
      }
      if (PACKAGE_FILES.has(normalized) || PACKAGE_FILES.has(path.basename(normalized))) {
        findings.push({
          severity: "block",
          file: file.path,
          message: "Package or lockfile changes are outside this MVP's allowed scope.",
        });
      }
    }

    const deletedFiles = changes.files.filter((file) => file.status === "deleted");
    if (deletedFiles.length >= 5) {
      findings.push({
        severity: "block",
        message: `Codex deleted ${deletedFiles.length} files, which exceeds the safety threshold.`,
      });
    }

    addPatternFinding(
      findings,
      addedText,
      /\bloadstring\s*\(/i,
      "block",
      "Added loadstring usage.",
    );
    addPatternFinding(
      findings,
      addedText,
      /\brequire\s*\(\s*\d[\d_]*\s*\)/i,
      "block",
      "Added a suspicious require call with a numeric asset ID.",
    );
    addPatternFinding(
      findings,
      addedText,
      /\bHttpService\b/i,
      "warning",
      "Added HttpService usage; verify that outbound HTTP behavior is intended.",
    );
    addPatternFinding(
      findings,
      addedText,
      /\bMarketplaceService\b/i,
      "warning",
      "Added MarketplaceService usage; verify purchase and ownership logic carefully.",
    );
    addPatternFinding(
      findings,
      addedText,
      /(?:\\x[0-9a-f]{2}){8,}|[A-Za-z0-9+/]{120,}={0,2}|string\.char\s*\(\s*(?:\d+\s*,\s*){12,}/i,
      "warning",
      "Added a potentially obfuscated string or encoded payload.",
    );

    return {
      findings: deduplicate(findings),
      blocked: findings.some((finding) => finding.severity === "block"),
    };
  }
}

function addPatternFinding(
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
