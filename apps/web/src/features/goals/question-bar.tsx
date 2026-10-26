import { answerQuestionBody } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MessageCircleQuestion } from 'lucide-react'
import { toast } from 'sonner'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { useAbility } from '@/hooks/use-ability'
import { answerQuestion, dismissQuestion, questionsQuery } from '@/lib/api'

/** A question the AI asked the team about this chat, answered right here; the AI passes it on. */
export function QuestionBar({ conversationId }: { conversationId: string }) {
  const { data = [] } = useQuery(questionsQuery(conversationId))
  const canAnswer = useAbility().can('update', 'Conversation')
  const pending = data.filter((q) => q.status === 'pending')
  if (pending.length === 0) return null
  return (
    <div className="mx-auto mb-2 flex w-full max-w-3xl flex-col gap-1.5 px-4">
      {pending.map((q) => (
        <QuestionCard
          key={q.id}
          id={q.id}
          question={q.question}
          conversationId={conversationId}
          canAnswer={canAnswer}
        />
      ))}
    </div>
  )
}

function QuestionCard({
  id,
  question,
  conversationId,
  canAnswer,
}: {
  id: string
  question: string
  conversationId: string
  canAnswer: boolean
}) {
  const queryClient = useQueryClient()
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['questions', conversationId] })
    void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] })
  }
  const answer = useMutation({
    mutationFn: (text: string) => answerQuestion(id, text),
    onSuccess: () => {
      toast.success('Thanks. The AI is passing it on to the customer.')
      refresh()
    },
  })
  const dismiss = useMutation({ mutationFn: () => dismissQuestion(id), onSuccess: refresh })
  const form = useAppForm({
    defaultValues: { answer: '' },
    validators: { onSubmit: answerQuestionBody },
    onSubmit: ({ value }) => answer.mutateAsync(value.answer.trim()),
  })
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-ai-border bg-ai-soft px-3 py-2.5 text-xs text-foreground">
      <span className="flex gap-2">
        <MessageCircleQuestion className="mt-px size-3.5 shrink-0 text-ai" />
        <span>
          <span className="font-medium">The AI is asking you:</span> {question}
        </span>
      </span>
      {canAnswer && (
        <form.AppForm>
          <form onSubmit={submitWith(form)} noValidate className="flex items-start gap-2 ps-5.5">
            <form.AppField name="answer">
              {(field) => (
                <field.TextField
                  label={<span className="sr-only">Your answer</span>}
                  placeholder="Your answer, e.g. NPR 2,000 each for 20+"
                  className="flex-1 gap-1 [&_input]:h-8 [&_input]:bg-background"
                />
              )}
            </form.AppField>
            <form.SubmitButton size="sm">Send to AI</form.SubmitButton>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={dismiss.isPending}
              onClick={() => dismiss.mutate()}
            >
              I’ll reply myself
            </Button>
          </form>
        </form.AppForm>
      )}
      <form.FormError error={answer.error} />
    </div>
  )
}
