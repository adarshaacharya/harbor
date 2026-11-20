import { type AlwaysAllowKey, type ApprovalItem, alwaysAllowKeyOf } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useAbility } from '@/hooks/use-ability'
import { alwaysAllowApproval, approvalsQuery, decideApproval, removeAllowRule } from '@/lib/api'
import { cn } from '@/lib/utils'

const TITLE: Record<ApprovalItem['kind'], string> = {
  reply: 'AI draft reply',
  nudge: 'AI draft follow-up',
  payment_link: 'The AI wants to send payment details',
  payment_check: 'Customer says they paid',
  custom_action: 'The AI wants to run an action',
  refund: 'The AI asks to refund an order',
  return: 'Return request',
  order_change: 'The AI asks to change an order',
  change: 'The AI asks to make a change',
  question: 'The AI has a question',
}

/** What "Always allow" turns on, said after it's done. */
const ALLOWED: Record<AlwaysAllowKey, string> = {
  nudges: 'Follow-ups go out on their own for 30 days.',
  orderChanges: 'The AI confirms and cancels orders on its own for 30 days.',
  returns: 'The AI accepts returns that fit your rules for 30 days.',
  customActions: 'Your custom actions run on their own for 30 days.',
}

/** What the AI holds for approval in this chat: a draft to send (or edit), or an action to allow. */
export function ApprovalBar({ conversationId }: { conversationId: string }) {
  const { data = [] } = useQuery(approvalsQuery(conversationId))
  const canDecide = useAbility().can('update', 'Conversation')
  if (data.length === 0) return null
  return (
    <div className="mx-auto mb-2 flex w-full max-w-3xl flex-col gap-1.5 px-4">
      {data.map((item) => (
        <ApprovalCard key={item.id} item={item} conversationId={conversationId} canDecide={canDecide} />
      ))}
    </div>
  )
}

export function ApprovalCard({
  item,
  conversationId,
  canDecide,
}: {
  item: ApprovalItem
  conversationId: string | null
  canDecide: boolean
}) {
  const queryClient = useQueryClient()
  const canChangeSettings = useAbility().can('update', 'Workspace')
  const allowKey = alwaysAllowKeyOf(item.kind)
  const draft = item.kind === 'reply' || item.kind === 'nudge'
  const paid = item.kind === 'payment_check'
  const isReturn = item.kind === 'return'
  const [text, setText] = useState(item.text ?? '')
  // Declining a return asks why first (optional), so the agent can tell the customer.
  const [declining, setDeclining] = useState(false)
  const [why, setWhy] = useState('')
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['approvals'] })
    void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] })
    void queryClient.invalidateQueries({ queryKey: ['returns', conversationId] })
  }
  const decide = useMutation({
    mutationFn: (approve: boolean) =>
      decideApproval(
        item.id,
        approve,
        draft && text !== item.text ? text : isReturn && !approve && why.trim() ? why.trim() : undefined,
      ),
    onSuccess: ({ done }) => {
      toast.success(done)
      refresh()
    },
    onError: (err) => toast.error(err.message),
  })
  // Approves this one and turns its kind to Auto, with Undo for the setting (this one stays approved).
  const allow = useMutation({
    mutationFn: () => alwaysAllowApproval(item.id, draft && text !== item.text ? text : undefined),
    onSuccess: ({ done, key, ruleId }) => {
      toast.success(done, {
        description: ALLOWED[key],
        action: {
          label: 'Undo',
          onClick: () =>
            void removeAllowRule(ruleId).then(
              () => {
                toast.success('It asks you again')
                void queryClient.invalidateQueries({ queryKey: ['ai-permissions'] })
              },
              (err: Error) => toast.error(err.message),
            ),
        },
      })
      refresh()
      void queryClient.invalidateQueries({ queryKey: ['ai-permissions'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const busy = decide.isPending || allow.isPending
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-ai-border bg-ai-soft px-3 py-2.5 text-xs text-foreground">
      <span className="flex items-center gap-2">
        <ShieldCheck className="size-3.5 shrink-0 text-ai" />
        <span className="font-medium">{TITLE[item.kind]}</span>
        {!draft && <span className="text-muted-foreground">· {item.summary}</span>}
      </span>
      {draft && (
        <Textarea
          aria-label="Draft"
          value={text}
          disabled={!canDecide}
          onChange={(e) => setText(e.target.value)}
          className="min-h-16 resize-y bg-background text-[13px]"
        />
      )}
      {(paid || isReturn) && item.text && <p className="whitespace-pre-line text-muted-foreground">{item.text}</p>}
      {declining && (
        <Textarea
          aria-label="Why"
          autoFocus
          value={why}
          onChange={(e) => setWhy(e.target.value)}
          placeholder="Why? (optional) e.g. sale items can't be returned"
          className="min-h-12 resize-y bg-background text-[13px]"
        />
      )}
      {item.photos.length > 0 && (
        <div className="flex gap-1.5">
          {item.photos.map((src) => (
            <a key={src} href={src} target="_blank" rel="noreferrer" aria-label="Open photo">
              <img src={src} alt="" className={cn('rounded-md border object-cover', paid ? 'h-28 w-20' : 'size-12')} />
            </a>
          ))}
        </div>
      )}
      {canDecide && (
        <div className="flex gap-2">
          {declining ? (
            <>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => decide.mutate(false)}>
                Decline
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDeclining(false)}>
                Back
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" disabled={busy || (draft && !text.trim())} onClick={() => decide.mutate(true)}>
                {draft
                  ? 'Send'
                  : paid
                    ? 'Mark paid'
                    : item.kind === 'refund'
                      ? 'Refund'
                      : isReturn
                        ? 'Accept'
                        : 'Approve'}
              </Button>
              {allowKey && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy || !canChangeSettings || (draft && !text.trim())}
                  title={
                    canChangeSettings ? 'Approve, and stop asking for these' : 'Only owners and admins can change this'
                  }
                  onClick={() => allow.mutate()}
                >
                  Always allow
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => (isReturn ? setDeclining(true) : decide.mutate(false))}
              >
                {draft ? 'Discard' : paid ? 'Not received' : 'Decline'}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
