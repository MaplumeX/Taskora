import { Module } from '@nestjs/common';
import { AgentModule } from '../agent/agent.module';
import { FeedModule } from '../feed/feed.module';
import { ReviewModule } from '../review/review.module';
import { McpController } from './mcp.controller';
import { McpService } from './mcp.service';

@Module({
  imports: [AgentModule, FeedModule, ReviewModule],
  controllers: [McpController],
  providers: [McpService],
})
export class McpModule {}
