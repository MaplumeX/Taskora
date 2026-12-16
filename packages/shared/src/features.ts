/**
 * 可选功能（Optional Feature）注册表。
 * 后端校验、客户端偏好归一化与「设置 → 功能」分页共用此定义；
 * 禁用功能只隐藏入口并回退核心呈现，不改写已有实体数据。
 * See ADR 2026-12-14-optional-feature-registry.
 */
export type FeatureId = 'projectBoard' | 'taskDependencies' | 'smartLists';

export type FeatureFlags = Partial<Record<FeatureId, boolean>>;

export interface OptionalFeatureDefinition {
  readonly id: FeatureId;
  readonly titleKey: string;
  readonly descriptionKey: string;
  readonly defaultEnabled: boolean;
}

export const OPTIONAL_FEATURES: readonly OptionalFeatureDefinition[] = [
  {
    id: 'projectBoard',
    titleKey: 'settings:featureProjectBoardTitle',
    descriptionKey: 'settings:featureProjectBoardDesc',
    defaultEnabled: false,
  },
  {
    id: 'taskDependencies',
    titleKey: 'settings:featureTaskDependenciesTitle',
    descriptionKey: 'settings:featureTaskDependenciesDesc',
    defaultEnabled: false,
  },
  {
    id: 'smartLists',
    titleKey: 'settings:featureSmartListsTitle',
    descriptionKey: 'settings:featureSmartListsDesc',
    defaultEnabled: false,
  },
] as const;

const FEATURE_BY_ID: Readonly<Record<FeatureId, OptionalFeatureDefinition>> = Object.fromEntries(
  OPTIONAL_FEATURES.map((def) => [def.id, def]),
) as Record<FeatureId, OptionalFeatureDefinition>;

export const FEATURE_IDS: readonly FeatureId[] = OPTIONAL_FEATURES.map((def) => def.id);

export function isFeatureId(value: string): value is FeatureId {
  return Object.prototype.hasOwnProperty.call(FEATURE_BY_ID, value);
}

/** 解析某项可选功能当前是否启用；未显式配置时回退注册表默认值。 */
export function resolveFeatureEnabled(
  features: FeatureFlags | null | undefined,
  id: FeatureId,
): boolean {
  const explicit = features?.[id];
  if (typeof explicit === 'boolean') return explicit;
  return FEATURE_BY_ID[id].defaultEnabled;
}

/** 仅保留注册表内的布尔项，过滤未知或非法值。 */
export function normalizeFeatureFlags(raw: unknown): FeatureFlags {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: FeatureFlags = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (isFeatureId(key) && typeof value === 'boolean') {
      result[key] = value;
    }
  }
  return result;
}
