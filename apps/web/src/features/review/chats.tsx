import { chatIssueLabel, type InspectorFlag } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FlaskConical, PenLine } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { ruleFrom, useRuleOffer } from '@/features/inbox/keep-rule'
import { useAbility } from '@/hooks/use-ability'
import { createTestChat, qualitySummaryQuery, setReviewVerdict } from '@/lib/api'

/** Marking a flagged chat: fixed, or not a problem (it won't flag the like again). */
export function useVerdict(flag: InspectorFlag) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (v: 'done' | 'wrong') => setReviewVerdict(flag.id, v),
    onSuccess: async (_, v) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['inspector'] }),
        queryClient.invalidateQueries({ queryKey: qualitySummaryQuery.queryKey }),
      ])
      toast.success(v === 'done' ? 'Marked fixed' : 'Noted. It won’t flag this again.')
    },
    onError: (err) => toast.error(err.message),
  })
}

/** One flagged chat: what went wrong in which reply, fixing a reply as a rule, or keeping the chat as a test. */
export function FlagDetail({ flag: f }: { flag: InspectorFlag }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Conversation')
  const [fixing, setFixing] = useState<string | null>(null)
  const keepTest = useMutation({
    mutationFn: () => createTestChat({ conversationId: f.conversationId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['learning', 'tests'] })
      toast.success('Kept as a test. It runs with the others.')
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <div className="flex flex-col gap-4">
      {f.issues.map((issue, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: issues are fixed, in the order the check found them
        <section key={i} className="flex flex-col gap-2 rounded-[10px] border p-3.5">
          <span className="flex items-center gap-2">
            <span className="rounded-[4px] bg-destructive/10 px-1.5 font-mono text-[10.5px] tracking-[0.04em] text-destructive uppercase">
              {chatIssueLabel[issue.kind] ?? issue.kind}
            </span>
            <span className="text-xs text-muted-foreground">in AI reply {issue.reply}</span>
          </span>
          <p className="text-foreground">{issue.problem}</p>
          {issue.replyText && (
            <blockquote dir="auto" className="border-s-2 ps-3 whitespace-pre-wrap text-muted-foreground">
              {issue.replyText}
            </blockquote>
          )}
          {canEdit && issue.messageId && fixing !== issue.messageId && (
            <Button size="sm" variant="outline" className="self-start" onClick={() => setFixing(issue.messageId)}>
              <PenLine data-icon="inline-start" />
              Fix it
            </Button>
          )}
          {issue.messageId && fixing === issue.messageId && (
            <FixIt messageId={issue.messageId} problem={issue.problem} onDone={() => setFixing(null)} />
          )}
        </section>
      ))}
      {canEdit && (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          disabled={keepTest.isPending}
          onClick={() => keepTest.mutate()}
        >
          <FlaskConical data-icon="inline-start" />
          Keep as test
        </Button>
      )}
    </div>
  )
}

/**
 * Fix it: the owner says what the AI should have said; it becomes a rule to keep (added to the right skill, or a new
 * one), the same as correcting a reply in the inbox.
 */
function FixIt({ messageId, problem, onDone }: { messageId: string; problem: string; onDone: () => void }) {
  const [text, setText] = useState('')
  const draft = useMutation({
    mutationFn: () => ruleFrom({ text, messageId }),
    onSuccess: (rule) => {
      if (!rule) {
        toast('Saved as a correction. It reads like a fact: add it to Knowledge if it should be one.')
        onDone()
        return
      }
      useRuleOffer.getState().put(rule)
      onDone()
    },
  })
  return (
    <Field label="What should it have said?">
      <Textarea
        aria-label="What should it have said?"
        rows={3}
        value={text}
        maxLength={1000}
        placeholder={problem}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" disabled={text.trim().length < 3 || draft.isPending} onClick={() => draft.mutate()}>
          {draft.isPending && <Spinner data-icon="inline-start" />}
          Make it a rule
        </Button>
      </div>
    </Field>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}
