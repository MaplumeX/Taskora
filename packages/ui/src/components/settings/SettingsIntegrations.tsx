import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Check, Copy, KeyRound, ShieldAlert } from 'lucide-react';
import {
  PAT_SCOPES,
  type CreatePatResponseDto,
  type PatScope,
  type PatSummaryDto,
} from '@taskora/shared';
import {
  apiClient,
  i18n,
  useCreatePersonalAccessToken,
  usePersonalAccessTokens,
  useRevokePersonalAccessToken,
} from '@taskora/api';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { SettingsGroup, SettingsPage, SettingsRow } from './SettingsList';

type ExpiryPreset = 'never' | '30d' | '90d' | '365d';

const EXPIRY_DAYS: Record<Exclude<ExpiryPreset, 'never'>, number> = {
  '30d': 30,
  '90d': 90,
  '365d': 365,
};

function computeExpiresAt(preset: ExpiryPreset): string | null {
  if (preset === 'never') return null;
  const days = EXPIRY_DAYS[preset];
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

function resolveMcpEndpoint(): string {
  const rawBase = apiClient.defaults.baseURL || '/api/v1';
  if (/^https?:\/\//i.test(rawBase)) {
    return `${rawBase.replace(/\/+$/, '')}/mcp`;
  }
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:7646';
  return `${origin.replace(/\/+$/, '')}/${rawBase.replace(/^\/+|\/+$/g, '')}/mcp`;
}

function resolveServerBaseUrl(): string {
  return resolveMcpEndpoint().replace(/\/mcp$/, '');
}

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat(i18n.language, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat(i18n.language, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(iso));
}

function isExpired(token: PatSummaryDto): boolean {
  return Boolean(token.expiresAt && new Date(token.expiresAt).getTime() <= Date.now());
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const { t } = useTranslation('settings');
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success(t('patCopied'));
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error(label);
    }
  };

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={() => void handleCopy()}
      aria-label={label}
      className="h-7 shrink-0 gap-1.5 px-2.5 text-xs"
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      <span>{t('patCopy')}</span>
    </Button>
  );
}

/**
 * 外部 Agent 接入与个人访问令牌管理（See ADR 2026-12-15-pat-and-shared-agent-tool-catalog &
 * ADR 2026-12-15-mcp-cli-and-agent-skill）。遵循 Things 3 视觉语言与 SettingsList 契约。
 */
export default function SettingsIntegrations() {
  const { t } = useTranslation(['settings', 'common']);
  const { data: tokens = [], isLoading, isError, refetch } = usePersonalAccessTokens();
  const createToken = useCreatePersonalAccessToken();
  const revokeToken = useRevokePersonalAccessToken();

  const [name, setName] = useState('');
  const [scope, setScope] = useState<PatScope>('write');
  const [expiry, setExpiry] = useState<ExpiryPreset>('never');
  const [formError, setFormError] = useState<string | null>(null);
  const [createdToken, setCreatedToken] = useState<CreatePatResponseDto | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<PatSummaryDto | null>(null);

  const mcpEndpoint = useMemo(() => resolveMcpEndpoint(), []);
  const serverBaseUrl = useMemo(() => resolveServerBaseUrl(), []);

  const mcpJsonSnippet = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            taskora: {
              type: 'http',
              url: mcpEndpoint,
              headers: {
                Authorization: `Bearer ${createdToken?.token ?? 'tsk_YOUR_TOKEN'}`,
              },
            },
          },
        },
        null,
        2,
      ),
    [mcpEndpoint, createdToken],
  );

  const cliQuickStart = useMemo(
    () =>
      [
        `npm install -g @maplume/taskora-cli`,
        `taskora auth login --url ${serverBaseUrl}`,
        `taskora skill install`,
      ].join('\n'),
    [serverBaseUrl],
  );

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || createToken.isPending) return;
    setFormError(null);
    createToken.mutate(
      {
        name: trimmed,
        scope,
        expiresAt: computeExpiresAt(expiry),
      },
      {
        onSuccess: (created) => {
          setCreatedToken(created);
          setName('');
          setScope('write');
          setExpiry('never');
        },
        onError: () => {
          setFormError(t('settings:patCreateFailed'));
        },
      },
    );
  };

  const confirmRevoke = () => {
    if (!revokeTarget || revokeToken.isPending) return;
    const targetId = revokeTarget.id;
    revokeToken.mutate(targetId, {
      onSuccess: () => {
        toast.success(t('settings:patRevoked'));
        if (createdToken?.id === targetId) {
          setCreatedToken(null);
        }
        setRevokeTarget(null);
      },
      onError: () => {
        toast.error(t('settings:patRevokeFailed'));
      },
    });
  };

  return (
    <SettingsPage>
      <div className="space-y-1 px-1">
        <h3 className="text-base font-semibold text-foreground">
          {t('settings:integrationsTitle')}
        </h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t('settings:integrationsHint')}
        </p>
      </div>
      {/* 一次性明文令牌横幅（仅创建成功后展示，关闭后不再可见） */}
      {createdToken && (
        <div
          role="status"
          className="rounded-lg border border-border bg-accent/60 p-4 text-sm text-foreground"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 font-semibold">
                <KeyRound className="h-4 w-4 shrink-0 text-primary" />
                <span>{t('settings:patCreatedBannerTitle')}</span>
              </div>
              <p className="text-xs text-muted-foreground">{t('settings:patCreatedBannerHint')}</p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setCreatedToken(null)}
              className="h-7 shrink-0 px-2 text-xs text-muted-foreground"
            >
              {t('settings:patDismiss')}
            </Button>
          </div>
          <div className="mt-3 flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2">
            <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs text-foreground">
              {createdToken.token}
            </code>
            <CopyButton value={createdToken.token} label={t('settings:patCopy')} />
          </div>
        </div>
      )}

      {/* 创建访问令牌 */}
      <SettingsGroup header={t('settings:patCreateHeading')}>
        <form onSubmit={handleCreate} className="space-y-4 p-4">
          <div className="space-y-1.5">
            <Label htmlFor="pat-name-input" className="text-sm font-medium text-foreground">
              {t('settings:patNameLabel')}
            </Label>
            <Input
              id="pat-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('settings:patNamePlaceholder')}
              maxLength={80}
              aria-invalid={Boolean(formError)}
              aria-describedby={formError ? 'pat-create-error' : undefined}
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-foreground">
              {t('settings:patScopeLabel')}
            </legend>
            <div className="grid gap-2">
              {PAT_SCOPES.map((option) => {
                const selected = scope === option;
                return (
                  <label
                    key={option}
                    className={cn(
                      'flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 text-sm transition-colors',
                      selected
                        ? 'border-primary/60 bg-accent/60 text-foreground'
                        : 'border-border bg-background text-foreground hover:bg-accent/30',
                    )}
                  >
                    <input
                      type="radio"
                      name="pat-scope"
                      value={option}
                      checked={selected}
                      onChange={() => setScope(option)}
                      className="mt-0.5 shrink-0 accent-primary"
                    />
                    <span className="min-w-0 space-y-0.5">
                      <span className="block font-medium">
                        {t(`settings:patScope_${option}`)}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {t(`settings:patScope_${option}Desc`)}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="pat-expiry-select" className="text-sm font-medium text-foreground">
                {t('settings:patExpiryLabel')}
              </Label>
              <select
                id="pat-expiry-select"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value as ExpiryPreset)}
                className="block h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="never">{t('settings:patExpiry_never')}</option>
                <option value="30d">{t('settings:patExpiry_30d')}</option>
                <option value="90d">{t('settings:patExpiry_90d')}</option>
                <option value="365d">{t('settings:patExpiry_365d')}</option>
              </select>
            </div>

            <Button type="submit" disabled={!name.trim() || createToken.isPending}>
              {createToken.isPending ? t('settings:patCreating') : t('settings:patCreateButton')}
            </Button>
          </div>

          {formError && (
            <p id="pat-create-error" role="alert" className="text-xs text-destructive">
              {formError}
            </p>
          )}
        </form>
      </SettingsGroup>

      {/* 已签发令牌列表 */}
      <SettingsGroup header={t('settings:patListHeading')}>
        {isLoading ? (
          <div className="space-y-3 p-4" aria-busy="true">
            <div className="h-10 animate-pulse rounded-md bg-muted/60" />
            <div className="h-10 animate-pulse rounded-md bg-muted/60" />
          </div>
        ) : isError ? (
          <div className="flex items-center justify-between gap-3 p-4 text-sm">
            <span className="text-destructive">{t('settings:patLoadFailed')}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => void refetch()}>
              {t('settings:patRetry')}
            </Button>
          </div>
        ) : tokens.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
            <KeyRound className="h-6 w-6 text-muted-foreground/60" />
            <p className="text-sm font-medium text-foreground">{t('settings:patEmptyTitle')}</p>
            <p className="max-w-md text-xs text-muted-foreground">{t('settings:patEmptyDesc')}</p>
          </div>
        ) : (
          tokens.map((token) => {
            const expired = isExpired(token);
            const metaParts = [
              `${token.prefix}…`,
              token.lastUsedAt
                ? t('settings:patLastUsed', { time: formatDateTime(token.lastUsedAt) })
                : t('settings:patNeverUsed'),
              expired
                ? t('settings:patExpired')
                : token.expiresAt
                  ? t('settings:patExpiresAt', { date: formatDate(token.expiresAt) })
                  : t('settings:patNeverExpires'),
            ];
            return (
              <SettingsRow
                key={token.id}
                label={
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate font-medium" title={token.name}>
                      {token.name}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-medium uppercase',
                        token.scope === 'admin'
                          ? 'bg-destructive/15 text-destructive'
                          : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {token.scope}
                    </span>
                  </span>
                }
                description={
                  <span className={cn('block truncate', expired && 'text-destructive')}>
                    {metaParts.join(' · ')}
                  </span>
                }
                control={
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setRevokeTarget(token)}
                    className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                  >
                    {t('settings:patRevoke')}
                  </Button>
                }
              />
            );
          })
        )}
      </SettingsGroup>

      {/* MCP 与 CLI 接入指引 */}
      <SettingsGroup header={t('settings:mcpGuideHeading')}>
        <div className="space-y-4 p-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {t('settings:mcpEndpointLabel')}
              </span>
              <CopyButton value={mcpEndpoint} label={t('settings:mcpEndpointLabel')} />
            </div>
            <pre className="overflow-x-auto rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-xs text-foreground">
              {mcpEndpoint}
            </pre>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {t('settings:mcpConfigLabel')}
              </span>
              <CopyButton value={mcpJsonSnippet} label={t('settings:mcpConfigLabel')} />
            </div>
            <pre className="overflow-x-auto rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-xs leading-relaxed text-foreground">
              {mcpJsonSnippet}
            </pre>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {t('settings:cliSetupLabel')}
              </span>
              <CopyButton value={cliQuickStart} label={t('settings:cliSetupLabel')} />
            </div>
            <pre className="overflow-x-auto rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-xs leading-relaxed text-foreground">
              {cliQuickStart}
            </pre>
          </div>
        </div>
      </SettingsGroup>

      {/* 吊销二次确认弹窗 */}
      <Dialog open={Boolean(revokeTarget)} onOpenChange={(open) => !open && setRevokeTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0 text-destructive" />
              <span>
                {revokeTarget
                  ? t('settings:patRevokeConfirmTitle', { name: revokeTarget.name })
                  : ''}
              </span>
            </DialogTitle>
            <DialogDescription>{t('settings:patRevokeConfirmDesc')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRevokeTarget(null)}>
              {t('common:cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={revokeToken.isPending}
              onClick={confirmRevoke}
            >
              {t('settings:patRevokeConfirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsPage>
  );
}
