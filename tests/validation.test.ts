import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "../src/configService";
import { ValidationService } from "../src/validationService";

describe("validation service", () => {
  it("blocks a failed required validator and warns for missing optional tools", async () => {
    const runner = vi.fn(async (command: string) => {
      if (command === "rojo") {
        return { exitCode: 1, stdout: "", stderr: "build failed", cancelled: false };
      }
      throw new Error("missing");
    });
    const report = await new ValidationService(runner).validate("C:/project", DEFAULT_CONFIG);

    expect(report.blocked).toBe(true);
    expect(report.results.find((result) => result.name === "rojoBuild")?.status).toBe("failed");
    expect(report.results.find((result) => result.name === "selene")?.status).toBe("warning");
  });

  it("never runs disabled validators", async () => {
    const runner = vi.fn();
    const config = structuredClone(DEFAULT_CONFIG);
    config.validation = { rojoBuild: "disabled", selene: "disabled", stylua: "disabled" };
    const report = await new ValidationService(runner).validate("C:/project", config);

    expect(runner).not.toHaveBeenCalled();
    expect(report.results.every((result) => result.status === "skipped")).toBe(true);
  });
});
