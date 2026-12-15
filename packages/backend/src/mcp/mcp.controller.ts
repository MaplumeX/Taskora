import { Controller, Delete, Get, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequirePatScope, type AuthenticatedRequestUser } from '../auth/pat-scope.decorator';
import { McpService } from './mcp.service';

/**
 * 无状态 Streamable HTTP MCP 入口（/api/v1/mcp）。
 * 入口放行 read 及以上 PAT（具体工具调用再按工具自身 scope 二次校验）。
 * See ADR 2026-12-15-mcp-cli-and-agent-skill.
 */
@UseGuards(JwtAuthGuard)
@RequirePatScope('read')
@Controller('mcp')
export class McpController {
  constructor(private readonly mcpService: McpService) {}

  @Post()
  async handlePost(
    @Req() req: Request & { user: AuthenticatedRequestUser },
    @Res() res: Response,
  ): Promise<void> {
    await this.mcpService.handlePost(req.user, req, res);
  }

  @Get()
  handleGet(@Res() res: Response): void {
    res
      .status(405)
      .setHeader('Allow', 'POST')
      .json({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Method not allowed: stateless MCP server only accepts POST requests.',
        },
        id: null,
      });
  }

  @Delete()
  handleDelete(@Res() res: Response): void {
    res
      .status(405)
      .setHeader('Allow', 'POST')
      .json({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Method not allowed: stateless MCP server has no server-side sessions.',
        },
        id: null,
      });
  }
}
