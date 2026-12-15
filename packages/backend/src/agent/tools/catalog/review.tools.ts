import { Type } from 'typebox';
import { compact } from '../taskora-tool';
import { defineSharedTool, type AnySharedTool, type ToolCatalogDeps } from '../tool-definition';

export function buildReviewTools(deps: ToolCatalogDeps, userId: string): AnySharedTool[] {
  const tools: AnySharedTool[] = [];

  if (deps.review) {
    const review = deps.review;
    tools.push(
      defineSharedTool({
        name: 'list_review_queue',
        label: 'List review queue',
        description:
          'List all Projects and Areas currently due for Review (nextReviewDate <= today in account time zone), ordered by nextReviewDate then sidebar order, plus the next upcoming review date.',
        scope: 'read',
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        parameters: Type.Object({}),
        execute: async () => review.getQueue(userId),
      }),
    );
  }

  tools.push(
    defineSharedTool({
      name: 'mark_reviewed',
      label: 'Mark reviewed',
      description:
        'Mark a Project or Area as reviewed today: sets lastReviewedOn to today and advances nextReviewDate by its Review Interval.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        kind: Type.Union([Type.Literal('project'), Type.Literal('area')]),
        id: Type.String(),
      }),
      execute: async (params) => {
        const result =
          params.kind === 'project'
            ? await deps.projects.markReviewed(userId, params.id)
            : await deps.areas.markReviewed(userId, params.id);
        return compact({
          kind: params.kind,
          id: result.id,
          title: result.title,
          lastReviewedOn: result.lastReviewedOn,
          nextReviewDate: result.nextReviewDate,
        });
      },
    }),
    defineSharedTool({
      name: 'postpone_review',
      label: 'Postpone review',
      description:
        'Postpone a Project or Area review by moving its nextReviewDate to a later ISO date (YYYY-MM-DD) without marking it reviewed.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        kind: Type.Union([Type.Literal('project'), Type.Literal('area')]),
        id: Type.String(),
        nextReviewDate: Type.String({ description: 'Target ISO date (YYYY-MM-DD)' }),
      }),
      execute: async (params) => {
        const result =
          params.kind === 'project'
            ? await deps.projects.update(userId, params.id, {
                nextReviewDate: params.nextReviewDate,
              })
            : await deps.areas.update(userId, params.id, {
                nextReviewDate: params.nextReviewDate,
              });
        return compact({
          kind: params.kind,
          id: result.id,
          title: result.title,
          nextReviewDate: result.nextReviewDate,
        });
      },
    }),
  );

  return tools;
}
