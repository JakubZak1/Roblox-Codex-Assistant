import { randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import http, { IncomingMessage, ServerResponse } from "node:http";
import { OperationService } from "./operationService";
import { ConfigService } from "./configService";
import { ProjectScanner } from "./projectScanner";
import { AssistantTask } from "./types";

const MAX_BODY_BYTES = 64 * 1024;

export interface LocalServerOptions {
  root: string;
  port?: number;
  operationService?: OperationService;
}

export class LocalServer {
  readonly pairingCode = randomInt(100_000, 1_000_000).toString();
  private readonly root: string;
  private readonly port: number;
  private readonly operations: OperationService;
  private readonly config = new ConfigService();
  private readonly scanner = new ProjectScanner();
  private readonly tokens = new Set<string>();
  private server?: http.Server;

  constructor(options: LocalServerOptions) {
    this.root = options.root;
    this.port = options.port ?? 32145;
    this.operations = options.operationService ?? new OperationService();
  }

  async start(): Promise<void> {
    if (this.server) {
      throw new Error("Local server is already running.");
    }
    this.server = http.createServer((request, response) => {
      void this.handle(request, response).catch((error: unknown) => {
        sendJson(response, 500, { error: errorMessage(error) });
      });
    });
    await new Promise<void>((resolve, reject) => {
      this.server?.once("error", reject);
      this.server?.listen(this.port, "127.0.0.1", resolve);
    });
  }

  async stop(): Promise<void> {
    await this.operations.cancelActiveForProject(this.root);
    if (!this.server) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      this.server?.close((error) => error ? reject(error) : resolve());
    });
    this.server = undefined;
  }

  get url(): string {
    const address = this.server?.address();
    const port = typeof address === "object" && address ? address.port : this.port;
    return `http://127.0.0.1:${port}`;
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader("Cache-Control", "no-store");
    const method = request.method ?? "GET";
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${this.port}`);

    if (method === "GET" && url.pathname === "/v1/health") {
      const active = this.operations.getActiveForProject(this.root);
      sendJson(response, 200, {
        ok: true,
        paired: this.tokens.size > 0,
        activeOperation: active ? { id: active.id, task: active.task, status: active.status, phaseMessage: active.phaseMessage } : null,
      });
      return;
    }
    if (method === "POST" && url.pathname === "/v1/pair") {
      const body = await readJson(request);
      if (!isObject(body) || typeof body.code !== "string" || !safeEqual(body.code, this.pairingCode)) {
        sendJson(response, 401, { error: "Invalid pairing code." });
        return;
      }
      const token = randomUUID();
      this.tokens.add(token);
      sendJson(response, 200, { token });
      return;
    }
    if (!this.isAuthorized(request)) {
      sendJson(response, 401, { error: "Pair with the local assistant first." });
      return;
    }

    if (method === "POST" && url.pathname === "/v1/operations") {
      const body = await readJson(request);
      if (!isObject(body) || !isTask(body.task) || typeof body.request !== "string" || body.request.length > 20_000) {
        sendJson(response, 400, { error: "Expected task and a request no longer than 20,000 characters." });
        return;
      }
      const record = this.operations.begin({
        root: this.root,
        task: body.task,
        request: body.request,
        file: typeof body.file === "string" ? body.file : undefined,
        streamOutput: true,
      });
      sendJson(response, 202, record);
      return;
    }
    if (method === "GET" && url.pathname === "/v1/history") {
      sendJson(response, 200, await this.operations.history.list(this.root));
      return;
    }
    if (method === "GET" && url.pathname === "/v1/project") {
      const config = await this.config.load(this.root);
      const project = await this.scanner.scan(this.root, config);
      sendJson(response, 200, {
        root: project.root,
        isRojoProject: project.isRojoProject,
        importantFolders: project.importantFolders,
        files: project.files.map((file) => ({ path: file.path, size: file.size })),
        dependencies: await this.operations.dependencies.status(this.root),
      });
      return;
    }
    if (method === "GET" && url.pathname === "/v1/dependencies/catalog") {
      sendJson(response, 200, this.operations.dependencies.catalog());
      return;
    }

    const dependencyRoute = /^\/v1\/operations\/([0-9a-f-]+)\/dependency\/(approve|reject)$/.exec(url.pathname);
    if (method === "POST" && dependencyRoute) {
      const [, operationId, action] = dependencyRoute;
      sendJson(
        response,
        200,
        action === "approve"
          ? await this.operations.approveDependency(operationId)
          : await this.operations.rejectDependency(operationId),
      );
      return;
    }

    const operationRoute = /^\/v1\/operations\/([0-9a-f-]+)(?:\/(diff|accept|revert|cancel))?$/.exec(url.pathname);
    if (operationRoute) {
      const [, operationId, action] = operationRoute;
      if (method === "GET" && !action) {
        const record = await this.operations.get(this.root, operationId);
        sendJson(response, record ? 200 : 404, record ?? { error: "Operation not found." });
        return;
      }
      if (method === "GET" && action === "diff") {
        const record = await this.operations.get(this.root, operationId);
        sendJson(response, record ? 200 : 404, record ? { diff: record.diff } : { error: "Operation not found." });
        return;
      }
      if (method === "POST" && action === "accept") {
        sendJson(response, 200, await this.operations.accept(operationId));
        return;
      }
      if (method === "POST" && action === "revert") {
        const active = await this.operations.get(this.root, operationId);
        const record = active?.status === "awaiting_approval"
          ? await this.operations.revert(operationId)
          : await this.operations.history.revert(this.root, operationId).then(() => this.operations.history.get(this.root, operationId));
        sendJson(response, 200, record);
        return;
      }
      if (method === "POST" && action === "cancel") {
        sendJson(response, 200, await this.operations.cancel(operationId));
        return;
      }
    }

    sendJson(response, 404, { error: "Not found." });
  }

  private isAuthorized(request: IncomingMessage): boolean {
    const header = request.headers.authorization;
    return Boolean(header?.startsWith("Bearer ") && this.tokens.has(header.slice("Bearer ".length)));
  }
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) {
      throw new Error("Request body exceeds 64 KB.");
    }
    chunks.push(buffer);
  }
  if (chunks.length === 0) {
    return {};
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  if (response.headersSent) {
    return;
  }
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(`${JSON.stringify(value)}\n`);
}

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function isTask(value: unknown): value is AssistantTask {
  return value === "generate"
    || value === "fix"
    || value === "plan"
    || value === "explain"
    || value === "explain_feature";
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
