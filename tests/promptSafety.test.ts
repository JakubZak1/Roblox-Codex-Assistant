import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/configService";
import { PromptBuilder } from "../src/promptBuilder";
import { SafetyChecker } from "../src/safetyChecker";
import { RojoProjectInfo } from "../src/types";

const project: RojoProjectInfo = {
  root: "C:/project",
  isRojoProject: true,
  files: [],
  importantFolders: [],
  warnings: [],
  summary: "Project summary",
};

describe("prompts and safety", () => {
  it("builds Roblox-aware edit and read-only plan prompts", () => {
    const builder = new PromptBuilder();
    const edit = builder.buildEditPrompt("generate", "Add sprinting", project, DEFAULT_CONFIG);
    const plan = builder.buildPlanPrompt("Add sprinting", project);

    expect(edit).toContain("Use Luau");
    expect(edit).toContain("Validate all client requests");
    expect(edit).toContain("Edit only files inside: src");
    expect(plan).toContain("Do not modify");
  });

  it("hard-blocks unsafe changes and warns on risky APIs", () => {
    const report = new SafetyChecker().check([
      "diff -- src/ServerScriptService/Main.server.lua",
      "+local player = Players.LocalPlayer",
      "+loadstring(\"bad\")",
      "+HttpService:GetAsync(\"https://example.com\")",
      "diff -- package.json",
      "+{}",
    ].join("\n"), {
      files: [
        { path: "src/ServerScriptService/Main.server.lua", status: "modified" },
        { path: "package.json", status: "added" },
      ],
    }, DEFAULT_CONFIG);

    expect(report.blocked).toBe(true);
    expect(report.findings.some((finding) => finding.message.includes("loadstring"))).toBe(true);
    expect(report.findings.some((finding) => finding.message.includes("LocalPlayer"))).toBe(true);
    expect(report.findings.some((finding) => finding.severity === "warning" && finding.message.includes("HttpService"))).toBe(true);
    expect(report.findings.some((finding) => finding.message.includes("outside configured"))).toBe(true);
  });

  it("blocks excessive deletion", () => {
    const files = Array.from({ length: 5 }, (_, index) => ({ path: `src/${index}.lua`, status: "deleted" as const }));
    expect(new SafetyChecker().check("", { files }, DEFAULT_CONFIG).blocked).toBe(true);
  });

  it("blocks numeric asset requires and obfuscation", () => {
    const report = new SafetyChecker().check(
      "diff -- src/Main.lua\n+require(123456)\n+" + "A".repeat(140),
      { files: [{ path: "src/Main.lua", status: "modified" }] },
      DEFAULT_CONFIG,
    );
    expect(report.blocked).toBe(true);
    expect(report.findings.some((finding) => finding.message.includes("numeric asset"))).toBe(true);
    expect(report.findings.some((finding) => finding.message.includes("obfuscated"))).toBe(true);
  });
});
