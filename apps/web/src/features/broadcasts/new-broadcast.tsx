import {
  BROADCAST_GROUPS,
  type BroadcastAudience,
  type BroadcastGroup,
  type BroadcastVariable,
  broadcastValue,
  createBroadcastBody,
  type MessageTemplate,
  matchAudience,
  templateVariables,
} from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { Users } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { blankLabel, templateLabel } from '@/features/templates/names'
import { TemplatePreview } from '@/features/templates/template-preview'
import { audienceCountQuery, createBroadcast, inboxesQuery, labelsQuery, templatesQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { AudienceBuilder, type MatchAudience } from './audience-builder'

type AudienceType = 'all' | 'group' | 'label' | 'match'
const SAMPLE_NAME = 'Lucía Gómez'

function variablesFor(template: MessageTemplate | undefined) {
  const part = (type: string) => template?.components.find((c) => c.type === type)
  const header = part('HEADER')?.format === 'TEXT' ? templateVariables(part('HEADER')?.text) : 0
  const body = templateVariables(part('BODY')?.text)
  // {{1}} in a body is nearly always the customer's name.
  return {
    header: Array.from({ length: header }, (): BroadcastVariable => ({ source: 'text', text: '' })),
    body: Array.from(
      { length: body },
      (_, i): BroadcastVariable => (i === 0 ? { source: 'first_name' } : { source: 'text', text: '' }),
    ),
  }
}

// The server's rules, plus what the form needs before it can send: every "same for all" value filled in,
// a label when sending to one, and a time in the future when scheduling.
const variable = z
  .object({ source: z.enum(['first_name', 'name', 'text']), text: z.string().trim().max(200).optional() })
  .refine((v) => v.source !== 'text' || v.text?.trim(), 'Fill this in')
const broadcastForm = z
  .object({
    name: createBroadcastBody.shape.name,
    inboxId: z.string(),
    templateId: z.string().min(1, 'Choose an approved template'),
    variables: z.object({ header: z.array(variable).max(1), body: z.array(variable).max(20) }),
    audienceType: z.enum(['all', 'group', 'label', 'match']),
    group: z.enum(Object.keys(BROADCAST_GROUPS) as [BroadcastGroup, ...BroadcastGroup[]]),
    label: z.string().max(60),
    // Checked only when it's the audience (below), so an unfinished one doesn't block another choice.
    matched: z.custom<MatchAudience>(),
    when: z.enum(['now', 'later']),
    scheduledAt: z.string(),
  })
  .superRefine((v, ctx) => {
    if (v.audienceType === 'label' && !v.label)
      ctx.addIssue({ code: 'custom', path: ['label'], message: 'Choose a label' })
    if (v.audienceType === 'match' && !matchAudience.safeParse(v.matched).success)
      ctx.addIssue({ code: 'custom', path: ['matched'], message: 'Finish each condition' })
    if (v.when === 'later' && !(v.scheduledAt && new Date(v.scheduledAt) > new Date()))
      ctx.addIssue({ code: 'custom', path: ['scheduledAt'], message: 'Pick a time in the future' })
  })

function VariableInput({
  label,
  value,
  onChange,
  id,
  invalid,
}: {
  label: string
  value: BroadcastVariable
  onChange: (v: BroadcastVariable) => void
  id: string
  invalid?: boolean
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <div className="flex gap-2">
        <Select
          value={value.source}
          onValueChange={(source) => onChange({ ...value, source: source as BroadcastVariable['source'] })}
        >
          <SelectTrigger aria-label={`${label} source`} className="w-36 shrink-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="first_name">First name</SelectItem>
            <SelectItem value="name">Full name</SelectItem>
            <SelectItem value="text">Same for all</SelectItem>
          </SelectContent>
        </Select>
        {value.source === 'text' ? (
          <Input
            id={id}
            maxLength={200}
            placeholder="e.g. 20% off"
            value={value.text ?? ''}
            onChange={(e) => onChange({ ...value, text: e.target.value })}
            aria-invalid={invalid}
          />
        ) : (
          <span id={id} className="flex h-9 items-center text-xs text-muted-foreground">
            Each customer’s own. “there” if unknown.
          </span>
        )}
      </div>
    </div>
  )
}

export function NewBroadcastDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient()
  const { data: inboxes = [] } = useQuery(inboxesQuery)
  const { data: templates } = useQuery(templatesQuery)
  const { data: labels = [] } = useQuery(labelsQuery)
  // Only numbers that can send.
  const whatsapp = inboxes.filter((i) => i.channel === 'whatsapp' && i.connected)
  const approved = (templates?.items ?? []).filter((t) => t.status === 'APPROVED')
  const [confirming, setConfirming] = useState(false)

  const send = useMutation({
    mutationFn: createBroadcast,
    onSuccess: (_, body) => {
      toast.success(body.scheduledAt ? 'Broadcast scheduled' : `Sending to ${count} customers`)
      void queryClient.invalidateQueries({ queryKey: ['broadcasts'] })
      onClose()
    },
    onError: (err) => {
      setConfirming(false)
      toast.error(err.message)
    },
  })
  // Submitting only checks the form; the broadcast goes out from the confirmation that follows.
  const form = useAppForm({
    defaultValues: {
      name: '',
      inboxId: whatsapp[0]?.id ?? '',
      templateId: '',
      variables: variablesFor(undefined),
      audienceType: 'all' as AudienceType,
      group: 'vip' as BroadcastGroup,
      label: labels[0]?.name ?? '',
      matched: { type: 'match', match: 'all', conditions: [{ field: 'group', is: 'vip' }] } as MatchAudience,
      when: 'now' as 'now' | 'later',
      scheduledAt: '',
    },
    validators: { onChange: broadcastForm },
    onSubmit: () => setConfirming(true),
  })
  const values = useStore(form.store, (st) => st.values)
  const submitted = useStore(form.store, (st) => st.submissionAttempts > 0)
  const { variables, audienceType, when, scheduledAt } = values
  const template = approved.find((t) => t.id === values.templateId)
  const invalid = (meta: { isBlurred: boolean; isValid: boolean }) => (meta.isBlurred || submitted) && !meta.isValid

  const audience: BroadcastAudience =
    audienceType === 'label'
      ? { type: 'label', label: values.label }
      : audienceType === 'group'
        ? { type: values.group }
        : audienceType === 'match'
          ? values.matched
          : { type: 'all' }
  const { data: reach } = useQuery({
    ...audienceCountQuery(audience),
    enabled:
      audience.type === 'label'
        ? Boolean(audience.label)
        : audience.type !== 'match' || matchAudience.safeParse(audience).success,
  })
  const count = reach?.count ?? 0
  // Left out by the shop's weekly cap on messages it starts.
  const capped = reach?.capped ?? 0

  const sample = {
    header: variables.header.map((v) => broadcastValue(v, SAMPLE_NAME)),
    body: variables.body.map((v) => broadcastValue(v, SAMPLE_NAME)),
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <form.AppForm>
          <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-6">
            <DialogHeader>
              <DialogTitle>New broadcast</DialogTitle>
              <DialogDescription>
                Replies land in each customer’s chat, where the AI or your team picks them up.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_280px]">
              <FieldGroup>
                <form.AppField name="name">
                  {(field) => (
                    <field.TextField
                      label="Name"
                      required
                      maxLength={120}
                      placeholder="Dashain offer"
                      description="Only your team sees it."
                    />
                  )}
                </form.AppField>
                {whatsapp.length > 1 && (
                  <form.AppField name="inboxId">
                    {(field) => (
                      <field.SelectField
                        label="Send from"
                        options={whatsapp.map((i) => ({ value: i.id, label: i.name }))}
                      />
                    )}
                  </form.AppField>
                )}
                <form.AppField
                  name="templateId"
                  listeners={{
                    onChange: ({ value }) =>
                      form.setFieldValue('variables', variablesFor(approved.find((t) => t.id === value))),
                  }}
                >
                  {(field) => (
                    <field.SelectField
                      label="Template"
                      placeholder="Choose an approved template"
                      options={approved.map((t) => ({
                        value: t.id,
                        label: (
                          <>
                            <span>{templateLabel(t.name)}</span>
                            <span className="text-muted-foreground">· {t.language}</span>
                          </>
                        ),
                      }))}
                    />
                  )}
                </form.AppField>
                {variables.header.length + variables.body.length > 0 && (
                  <div className="flex flex-col gap-3">
                    {variables.header.map((_, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: template variables are positional ({{1}}, {{2}})
                      <form.Field key={`h${i}`} name={`variables.header[${i}]`}>
                        {(field) => (
                          <VariableInput
                            id={`bc-h${i}`}
                            label={blankLabel('header', i)}
                            value={field.state.value}
                            onChange={field.handleChange}
                            invalid={submitted && !field.state.meta.isValid}
                          />
                        )}
                      </form.Field>
                    ))}
                    {variables.body.map((_, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: template variables are positional ({{1}}, {{2}})
                      <form.Field key={`b${i}`} name={`variables.body[${i}]`}>
                        {(field) => (
                          <VariableInput
                            id={`bc-b${i}`}
                            label={blankLabel('body', i)}
                            value={field.state.value}
                            onChange={field.handleChange}
                            invalid={submitted && !field.state.meta.isValid}
                          />
                        )}
                      </form.Field>
                    ))}
                  </div>
                )}

                <Field>
                  <FieldLabel>Who gets it</FieldLabel>
                  <form.Field name="audienceType">
                    {(field) => (
                      <RadioGroup
                        value={field.state.value}
                        onValueChange={(v) => field.handleChange(v as AudienceType)}
                        className="gap-2.5"
                      >
                        {(
                          [
                            { value: 'all', label: 'All customers' },
                            { value: 'group', label: 'A customer group', hint: 'VIP, at risk, window shoppers…' },
                            { value: 'label', label: 'Customers with a label' },
                            { value: 'match', label: 'Customers who match', hint: 'groups, fields, orders, city' },
                          ] as const
                        ).map((o) => (
                          <div key={o.value} className="flex items-center gap-2.5">
                            <RadioGroupItem id={`bc-aud-${o.value}`} value={o.value} />
                            <label htmlFor={`bc-aud-${o.value}`} className="text-[13px]">
                              {o.label}
                              {'hint' in o && <span className="text-muted-foreground"> · {o.hint}</span>}
                            </label>
                          </div>
                        ))}
                      </RadioGroup>
                    )}
                  </form.Field>
                  {audienceType === 'group' && (
                    <form.Field name="group">
                      {(field) => (
                        <Select
                          value={field.state.value}
                          onValueChange={(v) => field.handleChange(v as BroadcastGroup)}
                        >
                          <SelectTrigger aria-label="Customer group" className="ms-6.5 w-56">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.entries(BROADCAST_GROUPS).map(([value, label]) => (
                              <SelectItem key={value} value={value}>
                                {label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </form.Field>
                  )}
                  {audienceType === 'match' && (
                    <form.Field name="matched">
                      {(field) => (
                        <div className="ms-6.5">
                          <AudienceBuilder value={field.state.value} onChange={field.handleChange} />
                        </div>
                      )}
                    </form.Field>
                  )}
                  {audienceType === 'label' && (
                    <form.Field name="label">
                      {(field) => (
                        <>
                          <Select
                            value={field.state.value}
                            onValueChange={(v) => {
                              field.handleChange(v)
                              field.handleBlur()
                            }}
                          >
                            <SelectTrigger
                              aria-label="Label"
                              aria-invalid={invalid(field.state.meta)}
                              className="ms-6.5 w-56"
                            >
                              <SelectValue placeholder="Choose a label" />
                            </SelectTrigger>
                            <SelectContent>
                              {labels.map((l) => (
                                <SelectItem key={l.id} value={l.name}>
                                  {l.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {invalid(field.state.meta) && (
                            <FieldError className="ms-6.5" errors={field.state.meta.errors} />
                          )}
                        </>
                      )}
                    </form.Field>
                  )}
                  <p
                    className={cn(
                      'mt-1 flex items-center gap-1.5 text-[13px]',
                      count ? 'text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    <Users className="size-3.5" />
                    Reaches <span className="font-semibold tabular-nums">{count - capped}</span>{' '}
                    {count - capped === 1 ? 'customer' : 'customers'} on WhatsApp
                    {capped > 0 && (
                      <span className="text-muted-foreground"> · {capped} heard from you enough this week</span>
                    )}
                  </p>
                </Field>

                <Field>
                  <FieldLabel>When</FieldLabel>
                  <form.Field name="when">
                    {(field) => (
                      <RadioGroup
                        value={field.state.value}
                        onValueChange={(v) => field.handleChange(v as typeof when)}
                        className="flex gap-5"
                      >
                        <div className="flex items-center gap-2">
                          <RadioGroupItem id="bc-now" value="now" />
                          <label htmlFor="bc-now" className="text-[13px]">
                            Send now
                          </label>
                        </div>
                        <div className="flex items-center gap-2">
                          <RadioGroupItem id="bc-later" value="later" />
                          <label htmlFor="bc-later" className="text-[13px]">
                            Schedule
                          </label>
                        </div>
                      </RadioGroup>
                    )}
                  </form.Field>
                  {when === 'later' && (
                    <form.Field name="scheduledAt">
                      {(field) => (
                        <>
                          <Input
                            type="datetime-local"
                            aria-label="Send at"
                            value={field.state.value}
                            min={format(new Date(Date.now() + 60_000), "yyyy-MM-dd'T'HH:mm")}
                            onBlur={field.handleBlur}
                            onChange={(e) => field.handleChange(e.target.value)}
                            aria-invalid={invalid(field.state.meta)}
                            className="w-60"
                          />
                          {invalid(field.state.meta) && <FieldError errors={field.state.meta.errors} />}
                        </>
                      )}
                    </form.Field>
                  )}
                </Field>
              </FieldGroup>

              <div className="flex flex-col gap-2 md:sticky md:top-0 md:self-start">
                <span className="text-xs font-medium text-muted-foreground">Preview for {SAMPLE_NAME}</span>
                <div className="rounded-xl bg-[#efeae2] p-3 dark:bg-[#0b141a]">
                  {template ? (
                    <TemplatePreview components={template.components} params={sample} />
                  ) : (
                    <p className="py-8 text-center text-xs text-muted-foreground">Choose a template to preview it.</p>
                  )}
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <form.SubmitButton disabled={!values.inboxId || count === 0}>
                {when === 'now' ? `Send to ${count}` : 'Schedule'}
              </form.SubmitButton>
            </DialogFooter>
          </form>
        </form.AppForm>
      </DialogContent>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {when === 'now'
                ? `Send to ${count} ${count === 1 ? 'customer' : 'customers'} now?`
                : `Schedule for ${new Date(scheduledAt).toLocaleString()}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Each message counts toward your WhatsApp messaging limit, and marketing templates are billed by Meta. Sent
              messages cannot be taken back.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                send.mutate({
                  name: values.name.trim(),
                  inboxId: values.inboxId,
                  templateId: values.templateId,
                  variables,
                  audience,
                  scheduledAt: when === 'later' ? new Date(scheduledAt).toISOString() : undefined,
                })
              }
              disabled={send.isPending}
            >
              {send.isPending && <Spinner data-icon="inline-start" />}
              {when === 'now' ? 'Send broadcast' : 'Schedule'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  )
}
