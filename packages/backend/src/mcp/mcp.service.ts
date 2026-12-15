import { Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthenticatedRequestUser } from '../auth/pat-scope.decorator';
import { AgentToolsService } from '../agent/tools/agent-tools';
import { FeedService } from '../feed/feed.service';
import { ReviewService } from '../review/review.service';
import { AuthService } from '../auth/auth.service';
import { createStatelessMcpServer } from './mcp-adapter';
import { StreamableHTTPServerTransportClass } from './mcp-sdk';

@Injectable()
export class McpService {
  constructor(
    private readonly agentTools: AgentToolsService,
    private readonly feed: FeedService,
    private readonly review: ReviewService,
    private readonly auth: AuthService,
  ) {}

  /**
   * 处理单次无状态 Streamable HTTP MCP 请求：请求内建 Server + Transport，响应关闭即回收。
   * 禁止在进程内存保存 Mcp-Session-Id 状态表，以免重启断连或阻碍多实例扩展。
   * See ADR 2026-12-15-mcp-cli-and-agent-skill.
   */
  async handlePost(
    user: AuthenticatedRequestUser,
    req: Request,
    res: Response,
  ): Promise<void> {
    const catalog = this.agentTools.buildCatalog(user.id);
    const server = createStatelessMcpServer(user, catalog, {
      feed: this.feed,
      review: this.review,
      auth: this.auth,
    });
    const transport = new StreamableHTTPServerTransportClass({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on('close', () => {
      void transport.close();
      void server.close();
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }
}
