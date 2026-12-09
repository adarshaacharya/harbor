import { correctionBody } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { correctReply } from '@/lib/api'
import { ruleFrom, useRuleOffer } from './keep-rule'

/**
 * "Correct this" on an AI reply: what it should have said goes into the shop's knowledge (under the customer's
 * question), so the AI answers that way next time; the chat gets a private note. A correction about how the AI
 * should behave is then offered as a rule (see keep-rule.tsx).
 */
export function CorrectDialog({
  conversationId,
  messageId,
  onClose,
}: {
  conversationId: string
  messageId: string | null
  onClose: () => void
}) {
  return (
    <Dialog open={messageId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {messageId && (
          <CorrectForm key={messageId} conversationId={conversationId} messageId={messageId} onDone={onClose} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function CorrectForm({
  conversationId,
  messageId,
  onDone,
}: {
  conversationId: string
  messageId: string
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const save = useMutation({
    // Saved first; then, when the correction is about how the AI should behave, a rule to keep.
    mutationFn: async (text: string) => {
      await correctReply(messageId, text)
      return ruleFrom({ messageId, text })
    },
    onSuccess: (rule) => {
      toast.success('Saved to your knowledge')
      void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] })
      void queryClient.invalidateQueries({ queryKey: ['knowledge'] })
      onDone()
      if (rule) useRuleOffer.getState().put(rule)
    },
  })
  const form = useAppForm({
    defaultValues: { text: '' },
    validators: { onChange: correctionBody },
    onSubmit: ({ value }) => save.mutateAsync(value.text),
  })
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-4 text-[13px]">
        <DialogHeader>
          <DialogTitle className="text-[15px]">Correct this reply</DialogTitle>
          <DialogDescription>The AI answers this way next time.</DialogDescription>
        </DialogHeader>
        <form.AppField name="text">
          {(f) => (
            <f.TextareaField
              label="What it should have said"
              rows={4}
              maxLength={1000}
              placeholder="e.g. Delivery inside the valley takes 1–2 days and costs Rs 100."
            />
          )}
        </form.AppField>
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" size="sm" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton size="sm">Save</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
