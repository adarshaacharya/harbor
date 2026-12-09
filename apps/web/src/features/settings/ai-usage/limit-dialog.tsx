import type { AiLimitAction, AiLimitReplies, AiMonthStatus } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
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
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { saveAiLimit } from '@/lib/api'

const AT_LIMIT: { value: AiLimitAction; label: string; hint: string }[] = [
  {
    value: 'pause',
    label: 'Pause the extras',
    hint: 'Routines, follow-ups, memory and search indexing stop until next month or until you raise the limit.',
  },
  { value: 'warn', label: 'Only tell me', hint: 'Everything keeps running; you get the alerts.' },
]

const REPLIES: { value: AiLimitReplies; label: string; hint: string }[] = [
  { value: 'keep', label: 'The AI keeps answering', hint: 'Customers are never left waiting.' },
  { value: 'handover', label: 'Hand chats to the team', hint: 'New messages go to a person instead of the AI.' },
]

const limitForm = z.object({
  limit: z
    .string()
    .trim()
    .refine((v) => Number(v) > 0 && Number(v) <= 1_000_000, 'Enter an amount in US dollars, like 20'),
  atLimit: z.enum(['pause', 'warn']),
  limitReplies: z.enum(['keep', 'handover']),
  /** Empty: no per-chat cap. */
  chatLimit: z
    .string()
    .trim()
    .refine((v) => v === '' || (Number(v) > 0 && Number(v) <= 10_000), 'An amount in US dollars, like 1, or empty'),
  /** Empty: no per-task cap. */
  taskLimit: z
    .string()
    .trim()
    .refine((v) => v === '' || (Number(v) > 0 && Number(v) <= 10_000), 'An amount in US dollars, like 0.5, or empty'),
})

/** Sets the monthly AI limit and what happens when it is reached. Alerts go at 50%, 80% and 100%. */
export function LimitDialog({ month, onClose }: { month: AiMonthStatus | null; onClose: () => void }) {
  return (
    <Dialog open={month !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">{month && <LimitForm month={month} onDone={onClose} />}</DialogContent>
    </Dialog>
  )
}

function LimitForm({ month, onDone }: { month: AiMonthStatus; onDone: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: saveAiLimit,
    onSuccess: (_, body) => {
      toast.success(body.monthlyLimit === null ? 'Limit removed' : 'Limit saved')
      void queryClient.invalidateQueries({ queryKey: ['ai-usage'] })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      limit: month.limit === null ? '' : String(month.limit),
      atLimit: month.atLimit,
      limitReplies: month.limitReplies,
      chatLimit: month.chatLimit === null ? '' : String(month.chatLimit),
      taskLimit: month.taskLimit === null ? '' : String(month.taskLimit),
    },
    validators: { onChange: limitForm },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        monthlyLimit: Number(value.limit),
        atLimit: value.atLimit,
        limitReplies: value.limitReplies,
        chatDailyLimit: value.chatLimit ? Number(value.chatLimit) : null,
        taskLimit: value.taskLimit ? Number(value.taskLimit) : null,
      }),
  })
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)
  const pausing = useStore(form.store, (s) => s.values.atLimit === 'pause')

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-6">
        <DialogHeader>
          <DialogTitle>Monthly AI limit</DialogTitle>
          <DialogDescription>
            You hear at 50%, 80% and 100% of it, in the bell and on Telegram if you linked it.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <form.Field name="limit">
            {(field) => {
              const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
              return (
                <Field data-invalid={invalid}>
                  <FieldLabel htmlFor="ai-limit">Limit</FieldLabel>
                  <InputGroup>
                    <InputGroupAddon>
                      <InputGroupText>$</InputGroupText>
                    </InputGroupAddon>
                    <InputGroupInput
                      id="ai-limit"
                      inputMode="decimal"
                      placeholder="20"
                      autoFocus
                      aria-invalid={invalid}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value.replace(/[^0-9.]/g, ''))}
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupText>per month</InputGroupText>
                    </InputGroupAddon>
                  </InputGroup>
                  {invalid ? (
                    <FieldError errors={field.state.meta.errors} />
                  ) : (
                    <FieldDescription>Estimated spend, counted from the 1st of each month.</FieldDescription>
                  )}
                </Field>
              )
            }}
          </form.Field>
          <form.Field name="atLimit">
            {(field) => (
              <Choices
                legend="When it’s reached"
                name="at-limit"
                options={AT_LIMIT}
                value={field.state.value}
                onChange={(v) => field.handleChange(v)}
              />
            )}
          </form.Field>
          <form.Field name="chatLimit">
            {(field) => {
              const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
              return (
                <Field data-invalid={invalid}>
                  <FieldLabel htmlFor="ai-chat-limit">Per chat</FieldLabel>
                  <InputGroup>
                    <InputGroupAddon>
                      <InputGroupText>$</InputGroupText>
                    </InputGroupAddon>
                    <InputGroupInput
                      id="ai-chat-limit"
                      inputMode="decimal"
                      placeholder="No cap"
                      aria-invalid={invalid}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value.replace(/[^0-9.]/g, ''))}
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupText>a day</InputGroupText>
                    </InputGroupAddon>
                  </InputGroup>
                  {invalid ? (
                    <FieldError errors={field.state.meta.errors} />
                  ) : (
                    <FieldDescription>
                      Past it, that chat goes to a person. Stops one chat running up the bill.
                    </FieldDescription>
                  )}
                </Field>
              )
            }}
          </form.Field>
          <form.Field name="taskLimit">
            {(field) => {
              const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
              return (
                <Field data-invalid={invalid}>
                  <FieldLabel htmlFor="ai-task-limit">Per task</FieldLabel>
                  <InputGroup>
                    <InputGroupAddon>
                      <InputGroupText>$</InputGroupText>
                    </InputGroupAddon>
                    <InputGroupInput
                      id="ai-task-limit"
                      inputMode="decimal"
                      placeholder="No cap"
                      aria-invalid={invalid}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value.replace(/[^0-9.]/g, ''))}
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupText>each</InputGroupText>
                    </InputGroupAddon>
                  </InputGroup>
                  {invalid ? (
                    <FieldError errors={field.state.meta.errors} />
                  ) : (
                    <FieldDescription>
                      An assistant reply, job or routine run stops here and reports what it did.
                    </FieldDescription>
                  )}
                </Field>
              )
            }}
          </form.Field>
          {pausing && (
            <form.Field name="limitReplies">
              {(field) => (
                <Choices
                  legend="Customer chats"
                  name="limit-replies"
                  options={REPLIES}
                  value={field.state.value}
                  onChange={(v) => field.handleChange(v)}
                />
              )}
            </form.Field>
          )}
        </FieldGroup>
        <form.FormError error={save.error} />
        <DialogFooter className="gap-2">
          {month.limit !== null && (
            <Button
              type="button"
              variant="ghost"
              className="sm:me-auto"
              disabled={save.isPending}
              onClick={() =>
                save.mutate({
                  monthlyLimit: null,
                  atLimit: month.atLimit,
                  limitReplies: month.limitReplies,
                  chatDailyLimit: month.chatLimit,
                  taskLimit: month.taskLimit,
                })
              }
            >
              Remove limit
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton>Save</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}

function Choices<T extends string>({
  legend,
  name,
  options,
  value,
  onChange,
}: {
  legend: string
  name: string
  options: { value: T; label: string; hint: string }[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <FieldSet>
      <FieldLegend variant="label">{legend}</FieldLegend>
      <RadioGroup value={value} onValueChange={(v) => onChange(v as T)} className="gap-2.5">
        {options.map((o) => (
          <div key={o.value} className="flex items-start gap-2.5">
            <RadioGroupItem id={`${name}-${o.value}`} value={o.value} className="mt-0.5" />
            <Label htmlFor={`${name}-${o.value}`} className="flex flex-col items-start gap-0.5 font-normal">
              <span className="text-[13px] font-medium text-foreground">{o.label}</span>
              <span className="text-[13px] text-muted-foreground">{o.hint}</span>
            </Label>
          </div>
        ))}
      </RadioGroup>
    </FieldSet>
  )
}
