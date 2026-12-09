import { createGoalBody } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'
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
import { FieldGroup } from '@/components/ui/field'
import { createGoal } from '@/lib/api'

const goalForm = createGoalBody.omit({ conversationId: true }).extend({
  checkInHours: z.string().transform(Number).pipe(z.number().min(0.5).max(72)),
  maxMessages: z.string(),
  days: z.string(),
})

const EXAMPLES = [
  'Get her to confirm the wholesale order once the owner sends the price',
  'Find out which size he wants and place the order',
  'Get a review or photo after the delivery',
]

/** A teammate hands the AI an objective for this chat; it keeps at it on its own within the limits. */
export function GiveGoalDialog({
  conversationId,
  open,
  onOpenChange,
}: {
  conversationId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const create = useMutation({
    mutationFn: createGoal,
    onSuccess: () => {
      toast.success('The AI is on it')
      void queryClient.invalidateQueries({ queryKey: ['goals'] })
      onOpenChange(false)
      form.reset()
    },
  })
  const form = useAppForm({
    defaultValues: { objective: '', checkInHours: '4', maxMessages: '2', days: '7' },
    validators: { onChange: goalForm },
    onSubmit: ({ value }) =>
      create.mutateAsync({
        conversationId,
        objective: value.objective.trim(),
        checkInHours: Number(value.checkInHours),
        maxMessages: Number(value.maxMessages),
        days: Number(value.days),
      }),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form.AppForm>
          <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5">
            <DialogHeader>
              <DialogTitle>Give the AI a goal</DialogTitle>
              <DialogDescription>
                The AI works on it in this chat on its own: it checks in, messages the customer when it helps, and tells
                you if it gets stuck. It never messages at night or more than you allow.
              </DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <form.AppField name="objective">
                {(field) => (
                  <field.TextareaField
                    label="What should it get done?"
                    rows={3}
                    placeholder={EXAMPLES[0]}
                    description={`For example: “${EXAMPLES[1]}” or “${EXAMPLES[2]}”.`}
                  />
                )}
              </form.AppField>
              <div className="grid gap-4 sm:grid-cols-3">
                <form.AppField name="checkInHours">
                  {(field) => (
                    <field.SelectField
                      label="First check"
                      options={[
                        { value: '1', label: 'In 1 hour' },
                        { value: '4', label: 'In 4 hours' },
                        { value: '20', label: 'Tomorrow' },
                        { value: '48', label: 'In 2 days' },
                      ]}
                    />
                  )}
                </form.AppField>
                <form.AppField name="maxMessages">
                  {(field) => (
                    <field.SelectField
                      label="At most"
                      options={[1, 2, 3, 5].map((n) => ({
                        value: String(n),
                        label: `${n} ${n === 1 ? 'message' : 'messages'}`,
                      }))}
                    />
                  )}
                </form.AppField>
                <form.AppField name="days">
                  {(field) => (
                    <field.SelectField
                      label="Give up after"
                      options={[1, 3, 7, 14, 30].map((n) => ({
                        value: String(n),
                        label: `${n} ${n === 1 ? 'day' : 'days'}`,
                      }))}
                    />
                  )}
                </form.AppField>
              </div>
            </FieldGroup>
            <form.FormError error={create.error} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <form.SubmitButton>Start goal</form.SubmitButton>
            </DialogFooter>
          </form>
        </form.AppForm>
      </DialogContent>
    </Dialog>
  )
}
