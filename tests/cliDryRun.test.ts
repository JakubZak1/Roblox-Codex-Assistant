import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

describe("CLI dry run", () => {
  it("prints a plan prompt without invoking Codex", async () => {
    const root = path.resolve("examples/sample-rojo-project");
    const binary = path.resolve("dist/index.js");
    const result = await execFileAsync(
      process.execPath,
      [binary, "--dry-run", "plan", "Add sprinting"],
      { cwd: root, env: { ...process.env, ROBLOX_CODEX_DATA_DIR: path.join(os.tmpdir(), "roblox-codex-cli-data") } },
    );
    expect(result.stdout).toContain("Dry-run Codex prompt");
    expect(result.stdout).toContain("planning-only task");
  });

  it("prints an explain-feature prompt without invoking Codex", async () => {
    const root = path.resolve("examples/sample-rojo-project");
    const binary = path.resolve("dist/index.js");
    const result = await execFileAsync(
      process.execPath,
      [binary, "--dry-run", "explain-feature", "sprint system"],
      { cwd: root, env: { ...process.env, ROBLOX_CODEX_DATA_DIR: path.join(os.tmpdir(), "roblox-codex-cli-data") } },
    );
    expect(result.stdout).toContain("feature-explanation-only");
  });
});
