import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowUp, WifiOff } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Hint } from '@/components/ui/hint';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import {
  agentKeys,
  useAgentConfig,
  useConversationMessages,
  usePendingApprovals,
  useResolveApproval,
  useSendConversationMessage,
  useUiInteractionStore,
} from '@taskora/api';
import type { AgentMessageJson, ApprovalDecision, ConversationMessageDto } from '@taskora/shared';

import { buildChatItems, buildTurns, type ChatBlock } from './buildChatItems';
import { AgentTurn } from './AgentTurn';
import { ApprovalCard } from './ApprovalCard';
import { ComposerControls } from './ComposerControls';
import { ErrorBubble, UserBubble } from './bubbles';
import { useAgentStream } from './useAgentStream';

/**
 * Right-hand side of the Assistant page: message stream + tool cards +
 * approval cards + composer. ChatGPT-style: a centered max-width column for
 * both the transcript and the floating composer — no panel chrome.
 */
export function AgentChatView({
  conversationId,
  variant = 'page',
}: {
  conversationId: string;
  /** `panel`: the narrow side panel — full width with tighter gutters. */
  variant?: 'page' | 'panel';
}) {
  const { t } = useTranslation(['agent', 'common']);
  const queryClient = useQueryClient();
  const { data: messages = [], isLoading: messagesLoading } =
    useConversationMessages(conversationId);
  const { data: approvals = [] } = usePendingApprovals(conversationId);
  const sendMessage = useSendConversationMessage(conversationId);
  const resolveApproval = useResolveApproval(conversationId);
  const { data: config } = useAgentConfig();
  const openSettings = useUiInteractionStore((s) => s.openSettings);
  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  /** Stick to the bottom only while the user is already there; scrolling up
   *  through history pauses auto-scroll until they return to the bottom. */
  const stickToBottomRef = useRef(true);

  const stream = useAgentStream(conversationId);

  const blocks: ChatBlock[] = useMemo(
    () =>
      buildTurns(
        buildChatItems(
          messages.map((m) => m.message),
          stream.runningToolCallIds,
          stream.agentActive,
        ),
        {
          active: stream.agentActive,
          thinking: stream.streamingThinking,
          text: stream.streamingText,
        },
      ),
    [
      messages,
      stream.runningToolCallIds,
      stream.agentActive,
      stream.streamingThinking,
      stream.streamingText,
    ],
  );

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [blocks, approvals.length]);

  const handleSend = () => {
    const content = input.trim();
    if (!content || sendMessage.isPending) return;
    setInput('');
    stickToBottomRef.current = true;
    // Optimistic user bubble; the SSE message_end is deduped by text.
    queryClient.setQueryData<ConversationMessageDto[]>(
      agentKeys.messages(conversationId),
      (current) => {
        const list = current ?? [];
        return [
          ...list,
          {
            id: `local-${Date.now()}`,
            seq: list.length,
            message: { role: 'user', content } as AgentMessageJson,
            createdAt: new Date().toISOString(),
          },
        ];
      },
    );
    sendMessage.mutate(content, {
      onError: (error) => {
        toast.error(t('agent:error'), { description: (error as Error).message });
      },
    });
  };

  const busy = sendMessage.isPending || stream.agentActive;
  // Transcript and composer share one column: centered on the page, edge to
  // edge in the panel.
  const column = variant === 'panel' ? 'px-3' : 'max-w-3xl px-4 md:px-6';

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {config && !config.configured ? (
        <div className="border-b border-border bg-muted/40 px-4 py-2.5 text-center text-sm text-muted-foreground">
          {t('agent:notConfiguredHint')}{' '}
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0"
            onClick={() => openSettings('assistant')}
          >
            {t('agent:openSettings')}
          </Button>
        </div>
      ) : null}

      <div ref={scrollRef} onScroll={handleScroll} className="flex-1 overflow-y-auto">
        <div
          className={cn(
            'mx-auto w-full space-y-5 pb-6',
            column,
            variant === 'panel' ? 'pt-4' : 'pt-6',
          )}
        >
          {messagesLoading && blocks.length === 0 && approvals.length === 0 ? (
            <div
              role="status"
              aria-busy="true"
              aria-label={t('common:loading')}
              className="space-y-5"
            >
              <div className="flex justify-end">
                <div className="h-9 w-44 animate-pulse rounded-2xl bg-muted/60" />
              </div>
              <div className="space-y-2.5">
                <div className="h-4 w-3/4 animate-pulse rounded-md bg-muted/60" />
                <div className="h-4 w-1/2 animate-pulse rounded-md bg-muted/60" />
              </div>
            </div>
          ) : null}

          {blocks.map((block) =>
            block.kind === 'user' ? (
              <UserBubble key={block.id} text={block.text} />
            ) : block.kind === 'turn' ? (
              <AgentTurn key={block.id} turn={block} />
            ) : (
              <ErrorBubble key={block.id} text={block.text} />
            ),
          )}

          {approvals.map((approval) => (
            <ApprovalCard
              key={approval.id}
              approval={approval}
              pending={resolveApproval.isPending}
              onResolve={(decision: ApprovalDecision) =>
                resolveApproval.mutate(
                  { approvalId: approval.id, decision },
                  { onError: () => toast.error(t('agent:error')) },
                )
              }
            />
          ))}

          {stream.lastError ? <ErrorBubble text={stream.lastError} /> : null}
        </div>
      </div>

      {/* 悬浮输入框：与消息同宽居中，底部渐变过渡 */}
      <div className="shrink-0 bg-gradient-to-t from-background via-background to-background/80 pb-3 pt-2">
        <div className={cn('mx-auto w-full', column)}>
          {!stream.connected ? (
            <div className="flex items-center justify-center gap-1.5 pb-1.5 text-xs text-muted-foreground">
              <WifiOff className="h-3 w-3" />
              {t('agent:connectionLost')}
            </div>
          ) : null}
          <div className="rounded-3xl border border-border bg-background px-3 pb-1.5 pt-2 shadow-lg shadow-black/5">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={t('agent:messageInputPlaceholder')}
              rows={Math.min(6, Math.max(1, input.split('\n').length))}
              className="max-h-36 min-h-[2.25rem] resize-none border-0 bg-transparent p-2 shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            {/* 底部一行：左侧模型/思考快捷切换，右侧发送（ChatGPT/Claude 式布局） */}
            <div className="flex items-center justify-between gap-2">
              {config?.configured ? (
                <ComposerControls
                  modelId={config.modelId ?? ''}
                  thinkingLevel={config.thinkingLevel}
                  // Config changes reset the runtime and abort the active run,
                  // so lock the switchers while the agent is streaming.
                  disabled={busy}
                />
              ) : (
                <div className="h-8" />
              )}
              <Hint label={t('agent:send')}>
                <Button
                  size="icon"
                  onClick={handleSend}
                  disabled={!input.trim() || busy}
                  aria-label={t('agent:send')}
                  className="mb-0.5 h-8 w-8 shrink-0 rounded-full"
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
              </Hint>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
