import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HistoryService } from "../src/historyService";
import { DependencyService } from "../src/dependencyService";
import { OperationService } from "../src/operationService";
import { LocalServer } from "../src/server";
import { CodexRunResult, DependencyProposal } from "../src/types";
import { createRojoProject } from "./helpers";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("localhost backend", () => {
  it("requires pairing and serves operation status", async () => {
    const root = await createRojoProject();
    const data = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-server-data-"));
    roots.push(root, data);
    const codex = {
      run: async (): Promise<CodexRunResult> => ({
        exitCode: 0,
        invoked: true,
        cancelled: false,
        stdout: "read-only plan",
        stderr: "",
      }),
    };
    const operations = new OperationService({ codexRunner: codex, historyService: new HistoryService(data) });
    const server = new LocalServer({ root, port: 0, operationService: operations });
    await server.start();
    try {
      expect((await fetch(`${server.url}/v1/health`)).status).toBe(200);
      expect((await fetch(`${server.url}/v1/history`)).status).toBe(401);
      const pair = await fetch(`${server.url}/v1/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: server.pairingCode }),
      });
      const { token } = await pair.json() as { token: string };
      expect((await fetch(`${server.url}/v1/project`, {
        headers: { Authorization: `Bearer ${token}` },
      })).status).toBe(200);
      expect((await fetch(`${server.url}/v1/dependencies/catalog`, {
        headers: { Authorization: `Bearer ${token}` },
      })).status).toBe(200);
      const operation = await fetch(`${server.url}/v1/operations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ task: "plan", request: "plan a sprint system" }),
      });
      const record = await operation.json() as { id: string };
      await operations.wait(record.id);
      const status = await fetch(`${server.url}/v1/operations/${record.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect((await status.json() as { status: string }).status).toBe("accepted");
    } finally {
      await server.stop();
    }
  });

  it("exposes dependency approval and rejection endpoints", async () => {
    const root = await createRojoProject();
    const data = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-codex-server-dependency-data-"));
    roots.push(root, data);
    const proposal: DependencyProposal = {
      alias: "Promise",
      package: "evaera/promise",
      version: "3.1.0",
      reason: "curated",
      requiresSetup: true,
      status: "proposed",
    };
    class FakeDependencies extends DependencyService {
      override async propose(): Promise<DependencyProposal> {
        return structuredClone(proposal);
      }
    }
    const operations = new OperationService({
      dependencyService: new FakeDependencies(),
      historyService: new HistoryService(data),
    });
    const server = new LocalServer({ root, port: 0, operationService: operations });
    await server.start();
    try {
      const pair = await fetch(`${server.url}/v1/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: server.pairingCode }),
      });
      const { token } = await pair.json() as { token: string };
      const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
      const operation = await fetch(`${server.url}/v1/operations`, {
        method: "POST",
        headers,
        body: JSON.stringify({ task: "generate", request: "use promise" }),
      });
      const record = await operation.json() as { id: string };
      await operations.wait(record.id);
      const rejected = await fetch(`${server.url}/v1/operations/${record.id}/dependency/reject`, {
        method: "POST",
        headers,
      });
      expect(rejected.status).toBe(200);
      expect((await rejected.json() as { status: string }).status).toBe("cancelled");
    } finally {
      await server.stop();
    }
  });
});
