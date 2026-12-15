import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface McpRequestSchema<TParams = Record<string, unknown>> {
  readonly _params?: TParams;
}

export interface McpTransportInstance {
  handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
    parsedBody?: unknown,
  ): Promise<void>;
  close(): Promise<void>;
}

export interface McpServerInstance {
  setRequestHandler<TParams>(
    schema: McpRequestSchema<TParams>,
    handler: (request: { params: TParams }) => Promise<unknown>,
  ): void;
  connect(transport: McpTransportInstance): Promise<void>;
  close(): Promise<void>;
}

interface McpServerConstructor {
  new (
    serverInfo: { name: string; version: string },
    options?: { capabilities?: Record<string, unknown> },
  ): McpServerInstance;
}

interface StreamableHTTPTransportConstructor {
  new (options: {
    sessionIdGenerator: (() => string) | undefined;
    enableJsonResponse?: boolean;
  }): McpTransportInstance;
}

interface McpErrorConstructor {
  new (code: number, message: string): Error;
}

// packages/backend compiles to CommonJS with classic node moduleResolution while
// @modelcontextprotocol/sdk enforces Node package exports at runtime. Load via
// subpath exports here with strict structural interfaces so dist layout never breaks builds.
// See ADR 2026-12-15-mcp-cli-and-agent-skill.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const serverMod = require('@modelcontextprotocol/sdk/server/index.js') as {
  Server: McpServerConstructor;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const httpMod = require('@modelcontextprotocol/sdk/server/streamableHttp.js') as {
  StreamableHTTPServerTransport: StreamableHTTPTransportConstructor;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const typesMod = require('@modelcontextprotocol/sdk/types.js') as {
  ListToolsRequestSchema: McpRequestSchema<Record<string, never>>;
  CallToolRequestSchema: McpRequestSchema<{
    name: string;
    arguments?: Record<string, unknown>;
  }>;
  ListResourcesRequestSchema: McpRequestSchema<Record<string, never>>;
  ReadResourceRequestSchema: McpRequestSchema<{ uri: string }>;
  ErrorCode: { MethodNotFound: number; InvalidParams: number };
  McpError: McpErrorConstructor;
};

export const McpServerClass = serverMod.Server;
export const StreamableHTTPServerTransportClass = httpMod.StreamableHTTPServerTransport;
export const ListToolsRequestSchema = typesMod.ListToolsRequestSchema;
export const CallToolRequestSchema = typesMod.CallToolRequestSchema;
export const ListResourcesRequestSchema = typesMod.ListResourcesRequestSchema;
export const ReadResourceRequestSchema = typesMod.ReadResourceRequestSchema;
export const ErrorCode = typesMod.ErrorCode;
export const McpError = typesMod.McpError;

export function readBackendVersion(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8'),
    ) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}
