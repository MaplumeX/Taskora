import { Injectable, Optional } from '@nestjs/common';

import { TasksService } from '../../tasks/tasks.service';
import { ProjectsService } from '../../projects/projects.service';
import { AreasService } from '../../areas/areas.service';
import { TagsService } from '../../tags/tags.service';
import { SubtasksService } from '../../subtasks/subtasks.service';
import { ProjectHeadingsService } from '../../project-headings/project-headings.service';
import { FeedService } from '../../feed/feed.service';
import { ReviewService } from '../../review/review.service';
import { SmartListsService } from '../../smart-lists/smart-lists.service';
import type { TaskoraAgentTool } from './taskora-tool';
import type { AnySharedTool, ToolCatalogDeps } from './tool-definition';
import { toPiAgentTool } from './pi-adapter';
import { buildAreaTools } from './catalog/areas.tools';
import { buildProjectTools } from './catalog/projects.tools';
import { buildTaskTools } from './catalog/tasks.tools';
import { buildSubtaskTools } from './catalog/subtasks.tools';
import { buildHeadingTools } from './catalog/headings.tools';
import { buildTagTools } from './catalog/tags.tools';
import { buildViewTools } from './catalog/views.tools';
import { buildReviewTools } from './catalog/review.tools';
import { buildSmartListTools } from './catalog/smart-lists.tools';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tools are a heterogeneous set by design
export type AnyAgentTool = TaskoraAgentTool<any>;

/**
 * Read-only tools are named `list_*` / `get_*` / `search*`; every other
 * tool mutates the user's data. The runtime uses this to emit `data_changed`
 * SSE events so clients can refetch their domain caches.
 */
const READ_ONLY_TOOL_NAME = /^(list_|get_|search)/;

export function isReadOnlyToolName(name: string): boolean {
  return READ_ONLY_TOOL_NAME.test(name);
}

/**
 * Builds the shared Agent/MCP tool catalog for one user. Every tool closes over
 * the request user's `userId` and delegates to existing NestJS services, so
 * cross-user access is impossible and all writes flow through SyncHubService.
 * See ADR 2026-12-15-pat-and-shared-agent-tool-catalog.
 */
@Injectable()
export class AgentToolsService {
  constructor(
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
    private readonly areas: AreasService,
    private readonly tags: TagsService,
    private readonly subtasks: SubtasksService,
    private readonly projectHeadings: ProjectHeadingsService,
    private readonly feed: FeedService,
    @Optional() private readonly review?: ReviewService,
    @Optional() private readonly smartLists?: SmartListsService,
  ) {}

  private deps(): ToolCatalogDeps {
    return {
      tasks: this.tasks,
      projects: this.projects,
      areas: this.areas,
      tags: this.tags,
      subtasks: this.subtasks,
      projectHeadings: this.projectHeadings,
      feed: this.feed,
      review: this.review,
      smartLists: this.smartLists,
    };
  }

  /**
   * Best-effort resolution of entity ids in tool-call args to entity titles,
   * for the approval card snapshot (show names, not database ids). Ids that
   * match nothing are simply left out.
   */
  async resolveCallLabels(
    userId: string,
    args: Record<string, unknown>,
  ): Promise<Record<string, string>> {
    const ids = new Set<string>();
    for (const [key, value] of Object.entries(args)) {
      if ((key === 'tagIds' || key === 'blockedByIds') && Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === 'string') ids.add(item);
        }
      } else if ((key === 'id' || /Id$/.test(key)) && typeof value === 'string') {
        ids.add(value);
      }
    }
    if (ids.size === 0) return {};

    const labels: Record<string, string> = {};
    await Promise.all(
      [...ids].map(async (id) => {
        const lookups: Array<() => Promise<{ title?: string | null }>> = [
          () => this.projectHeadings.findOne(userId, id),
          () => this.areas.findOne(userId, id),
          () => this.projects.findOne(userId, id),
          () => this.tasks.findOne(userId, id),
          () => this.tags.findOne(userId, id),
          ...(this.smartLists ? [() => this.smartLists!.findOne(userId, id)] : []),
        ];
        for (const lookup of lookups) {
          try {
            const found = await lookup();
            if (found.title) labels[id] = found.title;
            return;
          } catch {
            // not this entity type; try the next
          }
        }
      }),
    );
    return labels;
  }

  /** Protocol-agnostic shared tool definitions (used by both pi-agent-core and MCP). */
  buildCatalog(userId: string): AnySharedTool[] {
    const deps = this.deps();
    return [
      ...buildAreaTools(deps, userId),
      ...buildProjectTools(deps, userId),
      ...buildTaskTools(deps, userId),
      ...buildSubtaskTools(deps, userId),
      ...buildHeadingTools(deps, userId),
      ...buildTagTools(deps, userId),
      ...buildViewTools(deps, userId),
      ...buildReviewTools(deps, userId),
      ...buildSmartListTools(deps, userId),
    ];
  }

  /** Tool set bound to a single user for the built-in pi-agent-core Assistant. */
  build(userId: string): AnyAgentTool[] {
    return this.buildCatalog(userId).map(toPiAgentTool);
  }
}
