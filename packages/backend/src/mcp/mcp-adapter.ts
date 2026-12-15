import { patScopeAllows, type PatScope } from '@taskora/shared';
import type { AuthenticatedRequestUser } from '../auth/pat-scope.decorator';
import type { AnySharedTool } from '../agent/tools/tool-definition';
import type { FeedService } from '../feed/feed.service';
import type { ReviewService } from '../review/review.service';
import type { AuthService } from '../auth/auth.service';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  McpServerClass,
  readBackendVersion,
  ReadResourceRequestSchema,
  type McpServerInstance,
} from './mcp-sdk';

export interface McpResourceDeps {
  feed: FeedService;
  review: ReviewService;
  auth: AuthService;
}

const STATIC_RESOURCES = [
  {
    uri: 'taskora://overview/today',
    name: 'Today overview',
    description: 'Combined feed of tasks and projects currently in Today (account time zone).',
    mimeType: 'application/json',
  },
  {
    uri: 'taskora://overview/inbox',
    name: 'Inbox overview',
    description: 'Unorganized tasks currently in Inbox.',
    mimeType: 'application/json',
  },
  {
    uri: 'taskora://overview/review',
    name: 'Review queue',
    description: 'Projects and Areas due for Review plus the next upcoming review date.',
    mimeType: 'application/json',
  },
  {
    uri: 'taskora://meta/account',
    name: 'Account metadata',
    description: 'Current user profile, account time zone, logging mode, and optional features.',
    mimeType: 'application/json',
  },
] as const;

/** Strip TypeBox Symbol keys so MCP inputSchema is clean JSON Schema. */
function toPlainJsonSchema(schema: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(schema)) as Record<string, unknown>;
}

function effectiveGrantedScope(user: AuthenticatedRequestUser): PatScope {
  return user.authType === 'pat' ? (user.patScope ?? 'read') : 'admin';
}

/**
 * 构造绑定到单次请求用户与权限范围的无状态 MCP Server。
 * See ADR 2026-12-15-mcp-cli-and-agent-skill.
 */
export function createStatelessMcpServer(
  user: AuthenticatedRequestUser,
  catalog: AnySharedTool[],
  resources: McpResourceDeps,
): McpServerInstance {
  const grantedScope = effectiveGrantedScope(user);
  const byName = new Map(catalog.map((t) => [t.name, t]));
  const visibleTools = catalog.filter((t) => patScopeAllows(grantedScope, t.scope));

  const server = new McpServerClass(
    { name: 'taskora', version: readBackendVersion() },
    { capabilities: { tools: {}, resources: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: visibleTools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: toPlainJsonSchema(tool.parameters) as {
        type: 'object';
        properties?: Record<string, object>;
        required?: string[];
      },
      annotations: {
        title: tool.label,
        readOnlyHint: tool.annotations.readOnlyHint,
        destructiveHint: tool.annotations.destructiveHint,
        idempotentHint: tool.annotations.idempotentHint,
        openWorldHint: false,
      },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: rawArgs } = request.params;
    const tool = byName.get(name);
    if (!tool) {
      throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
    }
    if (!patScopeAllows(grantedScope, tool.scope)) {
      return {
        isError: true,
        content: [
          {
            type: 'text' as const,
            text: `Insufficient token scope "${grantedScope}": tool "${name}" requires "${tool.scope}" scope.`,
          },
        ],
      };
    }

    try {
      const result = await tool.execute((rawArgs ?? {}) as never);
      const text = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
      return {
        content: [{ type: 'text' as const, text }],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        isError: true,
        content: [{ type: 'text' as const, text: message }],
      };
    }
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: STATIC_RESOURCES.map((r) => ({ ...r })),
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const { uri } = request.params;
    let payload: unknown;
    switch (uri) {
      case 'taskora://overview/today':
        payload = await resources.feed.findAll(user.id, 'today');
        break;
      case 'taskora://overview/inbox':
        payload = await resources.feed.findAll(user.id, 'inbox');
        break;
      case 'taskora://overview/review':
        payload = await resources.review.getQueue(user.id);
        break;
      case 'taskora://meta/account':
        payload = await resources.auth.getMe(user.id);
        break;
      default:
        throw new McpError(ErrorCode.InvalidParams, `Unknown resource URI: ${uri}`);
    }

    return {
      contents: [
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(payload, null, 2),
        },
      ],
    };
  });

  return server;
}
