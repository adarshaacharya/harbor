import type { AllowChoice, ApprovalItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { ApproveMenu, AskCard, CardBody, DeclineButton, toastAllowed } from '@/components/ask-card'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { offerRuleQuietly } from '@/features/inbox/keep-rule'
import { useAbility } from '@/hooks/use-ability'
import { approvalsQuery, decideApproval } from '@/lib/api'
import { cn } from '@/lib/utils'

const TITLE: Record<ApprovalItem['kind'], string> = {
  reply: 'AI draft reply',
  nudge: 'AI draft follow-up',
  comment_reply: 'AI reply to a comment',
  payment_link: 'Send payment details',
  payment_check: 'Customer says they paid',
  custom_action: 'Run an action',
  refund: 'Refund an order',
  reward: 'Thank them for a referral',
  return: 'Return request',
  order_change: 'Change an order',
  change: 'Make a change',
  question: 'The AI has a question',
}

/** What each kind's Approve and Decline say. */
const VERBS: Partial<Record<ApprovalItem['kind'], { approve: string; decline: string }>> = {
  reply: { approve: 'Send', decline: 'Discard' },
  nudge: { approve: 'Send', decline: 'Discard' },
  comment_reply: { approve: 'Send', decline: 'Discard' },
  payment_check: { approve: 'Mark paid', decline: 'Not received' },
  refund: { approve: 'Refund', decline: 'Decline' },
  return: { approve: 'Accept', decline: 'Decline' },
  reward: { approve: 'Send thank-you', decline: 'Not this time' },
}

const MONEY = new Set<ApprovalItem['kind']>(['payment_link', 'payment_check', 'refund', 'reward'])

/** What the AI holds for approval in this chat: a draft to send (or edit), or an action to allow. */
export function ApprovalBar({ conversationId }: { conversationId: string }) {
  const { data = [] } = useQuery(approvalsQuery(conversationId))
  if (data.length === 0) return null
  return (
    <div className="mx-auto mb-2 flex w-full max-w-3xl flex-col gap-1.5 px-4">
      {data.map((item) => (
        <ChatAskCard key={item.id} item={item} />
      ))}
    </div>
  )
}

/** One ask on the shared card: a draft to edit and send, or an action with its rows; Approve can widen the yes. */
export function ChatAskCard({ item }: { item: ApprovalItem }) {
  const queryClient = useQueryClient()
  const ability = useAbility()
  const canDecide = ability.can('update', 'Conversation')
  // Rules change the shop's skills: owners and admins.
  const canTeach = ability.can('update', 'Workspace')
  const draft = item.kind === 'reply' || item.kind === 'nudge' || item.kind === 'comment_reply'
  const verbs = VERBS[item.kind] ?? { approve: 'Approve', decline: 'Decline' }
  const [text, setText] = useState(item.text ?? '')
  const edited = draft && text !== item.text ? text : undefined
  const refresh = () => {
    for (const key of ['approvals', 'messages', 'returns', 'needs', 'today', 'ai-day'])
      void queryClient.invalidateQueries({ queryKey: [key] })
  }
  const decide = useMutation({
    mutationFn: (d: { approve: boolean; reason?: string; allow?: AllowChoice }) =>
      decideApproval(item.id, d.approve, d.approve ? edited : d.reason, d.allow),
    onSuccess: ({ done, ruleId }, d) => {
      if (d.allow && ruleId) toastAllowed(queryClient, done, d.allow, ruleId)
      else toast.success(done)
      refresh()
      // A reply draft the owner changed before sending: their change may be a rule to keep.
      if (d.approve && edited && canTeach && item.kind !== 'comment_reply')
        void offerRuleQuietly({ approvalId: item.id, text: edited.trim() })
    },
    onError: (err) => {
      toast.error(err.message)
      refresh()
    },
  })
  const busy = decide.isPending
  return (
    <AskCard
      kind={MONEY.has(item.kind) ? 'Money' : undefined}
      risk={item.risk}
      undo={item.undo}
      expiresAt={item.expiresAt}
      title={draft ? TITLE[item.kind] : `${TITLE[item.kind]} · ${item.summary}`}
      from={item.requestedBy ? `${item.requestedBy} asked` : undefined}
      rule={item.rule}
      state={item.status === 'failed' ? { is: 'failed', why: item.error ?? '' } : undefined}
      className="border-ai-border bg-ai-soft text-xs"
    >
      {draft && (
        <Textarea
          aria-label="Draft"
          dir="auto"
          value={text}
          disabled={!canDecide}
          onChange={(e) => setText(e.target.value)}
          className="min-h-16 resize-y bg-background text-[13px]"
        />
      )}
      {!draft && item.text && (
        <p dir="auto" className="whitespace-pre-line text-muted-foreground">
          {item.text}
        </p>
      )}
      {item.card && <CardBody card={item.card} />}
      {item.photos.length > 0 && (
        <div className="flex gap-1.5">
          {item.photos.map((src) => (
            <a key={src} href={src} target="_blank" rel="noreferrer" aria-label="Open photo">
              <img
                src={src}
                alt=""
                className={cn(
                  'rounded-md border object-cover',
                  item.kind === 'payment_check' ? 'h-28 w-20' : 'size-12',
                )}
              />
            </a>
          ))}
        </div>
      )}
      {canDecide && item.status === 'pending' && (
        <div className="flex flex-wrap gap-2">
          <ApproveMenu
            label={verbs.approve}
            allow={item.allow}
            disabled={busy || (draft && !text.trim())}
            onApprove={(allow) => decide.mutate({ approve: true, allow })}
          />
          {draft || item.kind === 'payment_check' ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => decide.mutate({ approve: false })}>
              {verbs.decline}
            </Button>
          ) : (
            <DeclineButton
              label={verbs.decline}
              placeholder={item.kind === 'return' ? 'Why? e.g. sale items can’t be returned' : undefined}
              disabled={busy}
              onDecline={(reason) => decide.mutate({ approve: false, reason })}
            />
          )}
        </div>
      )}
    </AskCard>
  )
}
