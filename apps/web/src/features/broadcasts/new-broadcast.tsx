import {
  type BroadcastAudience,
  type BroadcastVariable,
  broadcastValue,
  type MessageTemplate,
  templateVariables,
} from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { Users } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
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
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { TemplatePreview } from '@/features/templates/template-preview'
import { audienceCountQuery, createBroadcast, inboxesQuery, labelsQuery, templatesQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

type AudienceType = BroadcastAudience['type']
const SAMPLE_NAME = 'Sita Sharma'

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

function VariableInput({
  label,
  value,
  onChange,
  id,
}: {
  label: string
  value: BroadcastVariable
  onChange: (v: BroadcastVariable) => void
  id: string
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
  const whatsapp = inboxes.filter((i) => i.channel === 'whatsapp')
  const approved = (templates?.items ?? []).filter((t) => t.status === 'APPROVED')

  const [name, setName] = useState('')
  const [inboxId, setInboxId] = useState(whatsapp[0]?.id ?? '')
  const [templateId, setTemplateId] = useState('')
  const template = approved.find((t) => t.id === templateId)
  const [variables, setVariables] = useState(variablesFor(undefined))
  const [audienceType, setAudienceType] = useState<AudienceType>('all')
  const [label, setLabel] = useState(labels[0]?.name ?? '')
  const [when, setWhen] = useState<'now' | 'later'>('now')
  const [scheduledAt, setScheduledAt] = useState('')
  const [confirming, setConfirming] = useState(false)

  const audience: BroadcastAudience = audienceType === 'label' ? { type: 'label', label } : { type: audienceType }
  const { data: reach } = useQuery({
    ...audienceCountQuery(
      audience.type === 'label' ? { type: 'label', label: audience.label } : { type: audience.type },
    ),
    enabled: audience.type !== 'label' || Boolean(audience.label),
  })
  const count = reach?.count ?? 0
  const filled = [...variables.header, ...variables.body].every((v) => v.source !== 'text' || v.text?.trim())
  const laterOk = when === 'now' || (scheduledAt && new Date(scheduledAt) > new Date())
  const ready = name.trim() && inboxId && template && filled && laterOk && count > 0

  const sample = {
    header: variables.header.map((v) => broadcastValue(v, SAMPLE_NAME)),
    body: variables.body.map((v) => broadcastValue(v, SAMPLE_NAME)),
  }

  const send = useMutation({
    mutationFn: () =>
      createBroadcast({
        name: name.trim(),
        inboxId,
        templateId,
        variables,
        audience,
        scheduledAt: when === 'later' ? new Date(scheduledAt).toISOString() : undefined,
      }),
    onSuccess: () => {
      toast.success(when === 'now' ? `Sending to ${count} customers` : 'Broadcast scheduled')
      void queryClient.invalidateQueries({ queryKey: ['broadcasts'] })
      onClose()
    },
    onError: (err) => {
      setConfirming(false)
      toast.error(err.message)
    },
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (ready) setConfirming(true)
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <form onSubmit={onSubmit} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>New broadcast</DialogTitle>
            <DialogDescription>
              Replies land in each customer’s chat, where the AI or your team picks them up.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_280px]">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="bc-name">Name</FieldLabel>
                <Input
                  id="bc-name"
                  required
                  maxLength={120}
                  placeholder="Dashain offer"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <FieldDescription>Only your team sees it.</FieldDescription>
              </Field>
              {whatsapp.length > 1 && (
                <Field>
                  <FieldLabel htmlFor="bc-inbox">Send from</FieldLabel>
                  <Select value={inboxId} onValueChange={setInboxId}>
                    <SelectTrigger id="bc-inbox" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {whatsapp.map((i) => (
                        <SelectItem key={i.id} value={i.id}>
                          {i.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <Field>
                <FieldLabel htmlFor="bc-template">Template</FieldLabel>
                <Select
                  value={templateId}
                  onValueChange={(id) => {
                    setTemplateId(id)
                    setVariables(variablesFor(approved.find((t) => t.id === id)))
                  }}
                >
                  <SelectTrigger id="bc-template" className="w-full">
                    <SelectValue placeholder="Choose an approved template" />
                  </SelectTrigger>
                  <SelectContent>
                    {approved.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        <span className="font-mono text-xs">{t.name}</span>
                        <span className="text-muted-foreground">· {t.language}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              {variables.header.length + variables.body.length > 0 && (
                <div className="flex flex-col gap-3">
                  {variables.header.map((v, i) => (
                    <VariableInput
                      // biome-ignore lint/suspicious/noArrayIndexKey: one input per variable position
                      key={`h${i}`}
                      id={`bc-h${i}`}
                      label={`Header {{${i + 1}}}`}
                      value={v}
                      onChange={(next) =>
                        setVariables({ ...variables, header: variables.header.map((x, j) => (j === i ? next : x)) })
                      }
                    />
                  ))}
                  {variables.body.map((v, i) => (
                    <VariableInput
                      // biome-ignore lint/suspicious/noArrayIndexKey: one input per variable position
                      key={`b${i}`}
                      id={`bc-b${i}`}
                      label={`{{${i + 1}}}`}
                      value={v}
                      onChange={(next) =>
                        setVariables({ ...variables, body: variables.body.map((x, j) => (j === i ? next : x)) })
                      }
                    />
                  ))}
                </div>
              )}

              <Field>
                <FieldLabel>Who gets it</FieldLabel>
                <RadioGroup
                  value={audienceType}
                  onValueChange={(v) => setAudienceType(v as AudienceType)}
                  className="gap-2.5"
                >
                  {(
                    [
                      { value: 'all', label: 'All customers' },
                      { value: 'buyers', label: 'Buyers', hint: 'ordered at least once' },
                      { value: 'leads', label: 'Leads', hint: 'chatted, not ordered yet' },
                      { value: 'label', label: 'Customers with a label' },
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
                {audienceType === 'label' && (
                  <Select value={label} onValueChange={setLabel}>
                    <SelectTrigger aria-label="Label" className="ms-6.5 w-56">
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
                )}
                <p
                  className={cn(
                    'mt-1 flex items-center gap-1.5 text-[13px]',
                    count ? 'text-foreground' : 'text-muted-foreground',
                  )}
                >
                  <Users className="size-3.5" />
                  Reaches <span className="font-semibold tabular-nums">{count}</span>{' '}
                  {count === 1 ? 'customer' : 'customers'} on WhatsApp. Opted-out customers are left out.
                </p>
              </Field>

              <Field>
                <FieldLabel>When</FieldLabel>
                <RadioGroup value={when} onValueChange={(v) => setWhen(v as typeof when)} className="flex gap-5">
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
                {when === 'later' && (
                  <Input
                    type="datetime-local"
                    aria-label="Send at"
                    value={scheduledAt}
                    min={format(new Date(Date.now() + 60_000), "yyyy-MM-dd'T'HH:mm")}
                    onChange={(e) => setScheduledAt(e.target.value)}
                    className="w-60"
                  />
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
            <Button type="submit" disabled={!ready}>
              {when === 'now' ? `Send to ${count}` : 'Schedule'}
            </Button>
          </DialogFooter>
        </form>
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
            <AlertDialogAction onClick={() => send.mutate()} disabled={send.isPending}>
              {send.isPending && <Spinner data-icon="inline-start" />}
              {when === 'now' ? 'Send broadcast' : 'Schedule'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  )
}
