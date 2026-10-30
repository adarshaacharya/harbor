import { type AiTool, type AiToolBody, type AiToolParam, type AiToolTestResult, aiToolBody } from '@omni/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { Play, Plus, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { ViewTabs } from '@/components/data/view-tabs'
import { submitWith, useAppForm } from '@/components/form'
import { SecretValue } from '@/components/secret-value'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { aiToolCallsQuery, deleteAiTool, saveAiTool, testAiTool } from '@/lib/api'
import { cn } from '@/lib/utils'

export type ToolDraft = Omit<AiToolBody, 'secret' | 'enabled'>

export const bodyOf = (t: AiTool): AiToolBody => ({
  name: t.name,
  description: t.description,
  kind: t.kind,
  method: t.method,
  url: t.url,
  params: t.params,
  auth: t.auth,
  authHeader: t.authHeader,
  enabled: t.enabled,
})

export const EXAMPLES: { hint: string; draft: ToolDraft }[] = [
  {
    hint: 'Where is my parcel? The AI looks up the tracking number with your courier.',
    draft: {
      name: 'Track parcel',
      description:
        'Use when a customer asks where their order or parcel is. Needs the tracking number (from the order notes or the customer).',
      kind: 'lookup',
      method: 'GET',
      url: 'https://api.yourcourier.com/track/{tracking_number}',
      params: [
        { name: 'tracking_number', description: 'The parcel tracking or AWB number', type: 'string', required: true },
      ],
      auth: 'bearer',
      authHeader: null,
    },
  },
  {
    hint: 'Real stock from your POS or inventory system, before the AI promises anything.',
    draft: {
      name: 'Check store stock',
      description:
        'Use to check live stock of a product in the shop’s POS before confirming availability. Search by product name or code.',
      kind: 'lookup',
      method: 'GET',
      url: 'https://pos.yourshop.com/api/stock',
      params: [{ name: 'query', description: 'Product name or code', type: 'string', required: true }],
      auth: 'apikey',
      authHeader: 'X-Api-Key',
    },
  },
  {
    hint: 'Order status from your website, found by the customer’s own phone number.',
    draft: {
      name: 'Website order status',
      description:
        'Use when a customer asks about an order they placed on the website. Looks up their orders by their phone number.',
      kind: 'lookup',
      method: 'GET',
      url: 'https://yourshop.com/api/orders?phone={customer.phone}',
      params: [],
      auth: 'bearer',
      authHeader: null,
    },
  },
  {
    hint: 'Books a courier pickup. An action: the AI gets the customer’s yes first.',
    draft: {
      name: 'Book courier pickup',
      description:
        'Use to book a courier pickup for a confirmed order once the customer agrees on the address and time.',
      kind: 'action',
      method: 'POST',
      url: 'https://api.yourcourier.com/pickups',
      params: [
        { name: 'order_number', description: 'Our order number, e.g. 1004', type: 'string', required: true },
        { name: 'address', description: 'Full pickup or delivery address', type: 'string', required: true },
      ],
      auth: 'bearer',
      authHeader: null,
    },
  },
]

const blankParam: AiToolParam = { name: '', description: '', type: 'string', required: true }

export function ToolDialog({ value, onClose }: { value: AiTool | ToolDraft | null; onClose: () => void }) {
  return (
    <Dialog open={value !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        {value && <ToolForm key={'id' in value ? value.id : value.name} value={value} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

// The server's rules; an empty secret keeps the saved one.
const toolForm = z.object({
  ...aiToolBody.omit({ secret: true, enabled: true }).shape,
  secret: z.string().trim().max(500),
})

function ToolForm({ value, onDone }: { value: AiTool | ToolDraft; onDone: () => void }) {
  const queryClient = useQueryClient()
  const existing = 'id' in value ? value : undefined
  const start = existing ? bodyOf(existing) : value
  const [sample, setSample] = useState<Record<string, string>>({})
  const [editingKey, setEditingKey] = useState(false)
  const [result, setResult] = useState<AiToolTestResult | null>(null)
  const refetch = () => void queryClient.invalidateQueries({ queryKey: ['ai-tools'] })

  const body = ({ secret, ...draft }: z.input<typeof toolForm>): AiToolBody => ({
    ...draft,
    enabled: existing?.enabled ?? true,
    ...(secret.trim() ? { secret: secret.trim() } : {}),
  })
  const save = useMutation({
    mutationFn: (b: AiToolBody) => saveAiTool(b, existing?.id),
    onSuccess: () => {
      toast.success(existing ? 'Tool saved' : 'Tool added. The AI can use it from the next message.')
      refetch()
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      name: start.name,
      description: start.description,
      kind: start.kind,
      method: start.method,
      url: start.url,
      params: start.params,
      auth: start.auth,
      authHeader: start.authHeader,
      secret: '',
    } as z.input<typeof toolForm>,
    validators: { onChange: toolForm },
    onSubmit: ({ value }) => save.mutateAsync(body(value)),
  })
  const draft = useStore(form.store, (s) => s.values)
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)
  const remove = useMutation({
    mutationFn: () => deleteAiTool(existing?.id ?? ''),
    onSuccess: () => {
      toast.success(`Deleted ${draft.name}`)
      refetch()
      onDone()
    },
  })
  const test = useMutation({
    mutationFn: () => {
      const input = Object.fromEntries(
        draft.params
          .filter((p) => sample[p.name]?.trim())
          .map((p) => {
            const raw = sample[p.name]?.trim() ?? ''
            return [p.name, p.type === 'number' ? Number(raw) : p.type === 'boolean' ? raw === 'true' : raw]
          }),
      )
      return testAiTool({
        ...body(draft),
        id: existing?.id,
        input,
        customer: { name: 'Test Customer', phone: sample['customer.phone'] ?? '' },
      })
    },
    onMutate: () => setResult(null),
    onSuccess: setResult,
    onError: (err) => toast.error(err.message),
  })

  const ready = toolForm.safeParse(draft).success
  const usesPhone = draft.url.includes('{customer.phone}')
  const pretty = (() => {
    if (!result?.body) return ''
    try {
      return JSON.stringify(JSON.parse(result.body), null, 2)
    } catch {
      return result.body
    }
  })()

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5">
        <DialogHeader>
          <DialogTitle>{existing ? draft.name : 'New AI tool'}</DialogTitle>
          <DialogDescription>
            Describe it well: the AI decides when to call it from the description alone.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <form.AppField name="name">{(field) => <field.TextField label="Name" maxLength={60} />}</form.AppField>
          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-medium">Type</span>
            <form.Field name="kind">
              {(field) => (
                <ViewTabs
                  label="Type"
                  value={field.state.value}
                  onChange={(v) => field.handleChange(v)}
                  tabs={[
                    { value: 'lookup', label: 'Lookup' },
                    { value: 'action', label: 'Action' },
                  ]}
                />
              )}
            </form.Field>
          </div>
        </div>
        <form.AppField name="description">
          {(field) => (
            <field.TextareaField
              label="When the AI should use it"
              className="[&_textarea]:min-h-16"
              maxLength={600}
              description={
                draft.kind === 'action'
                  ? 'Actions change something (book, cancel, refund). The AI explains it and gets the customer’s yes first.'
                  : 'Lookups only read information, like tracking or stock.'
              }
            />
          )}
        </form.AppField>

        <div className="grid gap-3 sm:grid-cols-[96px_1fr]">
          <form.AppField name="method">
            {(field) => (
              <field.SelectField
                label="Method"
                options={[
                  { value: 'GET', label: 'GET' },
                  { value: 'POST', label: 'POST' },
                ]}
              />
            )}
          </form.AppField>
          <form.AppField
            name="url"
            listeners={{
              onChange: ({ value, fieldApi }) => {
                if (value.trim() !== value) fieldApi.setValue(value.trim())
              },
            }}
          >
            {(field) => <field.TextField label="Address" className="[&_input]:font-mono [&_input]:text-xs" />}
          </form.AppField>
        </div>
        <p className="-mt-3 text-xs text-muted-foreground">
          Put an input in the address as <code className="rounded bg-muted px-1">{'{name}'}</code>. Others go in the{' '}
          {draft.method === 'GET' ? 'query string' : 'JSON body'}.{' '}
          <code className="rounded bg-muted px-1">{'{customer.phone}'}</code> and{' '}
          <code className="rounded bg-muted px-1">{'{customer.email}'}</code> come from the customer’s profile, so the
          AI can only look up the person it is talking to.
        </p>

        <form.Field name="params" mode="array">
          {(params) => (
            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium">Inputs the AI fills in</span>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={params.state.value.length >= 10}
                  onClick={() => params.pushValue(blankParam)}
                >
                  <Plus data-icon="inline-start" />
                  Add input
                </Button>
              </div>
              {params.state.value.length === 0 && (
                <p className="text-xs text-muted-foreground">None. The tool runs with only what is in the address.</p>
              )}
              {params.state.value.map((_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: inputs are edited in place by position
                <div key={i} className="grid grid-cols-[150px_1fr_96px_auto_auto] items-center gap-2">
                  <form.Field name={`params[${i}].name`}>
                    {(field) => (
                      <Input
                        aria-label="Input name"
                        placeholder="name"
                        className="font-mono text-xs"
                        value={field.state.value}
                        onBlur={field.handleBlur}
                        onChange={(e) => field.handleChange(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'))}
                        aria-invalid={(field.state.meta.isBlurred || submitted) && !field.state.meta.isValid}
                      />
                    )}
                  </form.Field>
                  <form.Field name={`params[${i}].description`}>
                    {(field) => (
                      <Input
                        aria-label="What it is"
                        placeholder="What it is, for the AI"
                        value={field.state.value}
                        onBlur={field.handleBlur}
                        onChange={(e) => field.handleChange(e.target.value)}
                        aria-invalid={(field.state.meta.isBlurred || submitted) && !field.state.meta.isValid}
                      />
                    )}
                  </form.Field>
                  <form.Field name={`params[${i}].type`}>
                    {(field) => (
                      <Select
                        value={field.state.value}
                        onValueChange={(v) => field.handleChange(v as AiToolParam['type'])}
                      >
                        <SelectTrigger aria-label="Type" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="string">Text</SelectItem>
                          <SelectItem value="number">Number</SelectItem>
                          <SelectItem value="boolean">Yes/no</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  </form.Field>
                  <form.Field name={`params[${i}].required`}>
                    {(field) => (
                      <label className="flex items-center gap-1 text-xs text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={field.state.value}
                          onChange={(e) => field.handleChange(e.target.checked)}
                        />
                        Required
                      </label>
                    )}
                  </form.Field>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Remove input"
                    onClick={() => params.removeValue(i)}
                  >
                    <X />
                  </Button>
                </div>
              ))}
            </section>
          )}
        </form.Field>

        <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
          <form.AppField name="auth">
            {(field) => (
              <field.SelectField
                label="Login"
                options={[
                  { value: 'none', label: 'None' },
                  { value: 'bearer', label: 'Bearer token' },
                  { value: 'apikey', label: 'API key header' },
                  { value: 'basic', label: 'Username and password' },
                ]}
              />
            )}
          </form.AppField>
          {draft.auth !== 'none' && (
            <div className={cn('grid gap-3', draft.auth === 'apikey' && 'sm:grid-cols-[140px_1fr]')}>
              {draft.auth === 'apikey' && (
                <form.Field name="authHeader">
                  {(field) => {
                    const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
                    return (
                      <Field data-invalid={invalid}>
                        <FieldLabel htmlFor={field.name}>Header</FieldLabel>
                        <Input
                          id={field.name}
                          name={field.name}
                          value={field.state.value ?? ''}
                          placeholder="X-Api-Key"
                          onBlur={field.handleBlur}
                          onChange={(e) => field.handleChange(e.target.value.trim() || null)}
                          aria-invalid={invalid}
                        />
                        {invalid && <FieldError errors={field.state.meta.errors} />}
                      </Field>
                    )
                  }}
                </form.Field>
              )}
              {existing?.hasSecret && !editingKey ? (
                <div className="flex flex-col gap-1.5">
                  <Label>
                    {draft.auth === 'basic' ? 'username:password' : draft.auth === 'bearer' ? 'Token' : 'Key'}
                  </Label>
                  <SecretValue
                    secret={{ name: 'tool.key', id: existing.id }}
                    label="key"
                    onEdit={(current) => {
                      form.setFieldValue('secret', current)
                      setEditingKey(true)
                    }}
                  />
                </div>
              ) : (
                <form.AppField name="secret">
                  {(field) => (
                    <field.PasswordField
                      label={draft.auth === 'basic' ? 'username:password' : draft.auth === 'bearer' ? 'Token' : 'Key'}
                      autoComplete="off"
                    />
                  )}
                </form.AppField>
              )}
            </div>
          )}
        </div>

        <section className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-3">
          <span className="text-[13px] font-medium">Test it</span>
          <div className="grid gap-2 sm:grid-cols-2">
            {draft.params
              .filter((p) => p.name)
              .map((p) => (
                <Input
                  key={p.name}
                  aria-label={`Sample ${p.name}`}
                  placeholder={`${p.name} · ${p.description}`}
                  value={sample[p.name] ?? ''}
                  onChange={(e) => setSample((s) => ({ ...s, [p.name]: e.target.value }))}
                />
              ))}
            {usesPhone && (
              <Input
                aria-label="Sample customer phone"
                placeholder="customer.phone · e.g. 9800000000"
                value={sample['customer.phone'] ?? ''}
                onChange={(e) => setSample((s) => ({ ...s, 'customer.phone': e.target.value }))}
              />
            )}
          </div>
          <div className="flex items-center gap-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!ready || test.isPending}
              onClick={() => test.mutate()}
            >
              {test.isPending ? <Spinner data-icon="inline-start" /> : <Play data-icon="inline-start" />}
              Run test
            </Button>
            {draft.kind === 'action' && (
              <span className="text-xs text-warning-foreground">Tests of actions are sent for real.</span>
            )}
            {result && (
              <span
                className={cn(
                  'text-xs font-medium tabular-nums',
                  result.ok ? 'text-success-foreground' : 'text-destructive',
                )}
              >
                {result.ok ? 'Worked' : (result.error ?? 'Failed')} · {result.status ?? '—'} · {result.durationMs} ms
              </span>
            )}
          </div>
          {result && pretty && (
            <pre className="max-h-56 overflow-auto rounded-md bg-background p-2.5 font-mono text-[11px] whitespace-pre-wrap">
              {pretty.slice(0, 6000)}
            </pre>
          )}
        </section>

        {existing && <RecentCalls id={existing.id} />}

        <form.FormError error={save.error} />
        <DialogFooter className="sm:justify-between">
          {existing ? (
            <Button
              type="button"
              variant="ghost"
              className="text-destructive"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              <Trash2 data-icon="inline-start" />
              Delete
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onDone}>
              Cancel
            </Button>
            <form.SubmitButton>{existing ? 'Save' : 'Add tool'}</form.SubmitButton>
          </div>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}

function RecentCalls({ id }: { id: string }) {
  const { data: calls = [] } = useQuery(aiToolCallsQuery(id))
  if (calls.length === 0) return null
  return (
    <section className="flex flex-col gap-1.5">
      <span className="text-[13px] font-medium">Recent calls</span>
      <ul className="max-h-40 divide-y overflow-y-auto rounded-lg border text-xs">
        {calls.map((c) => (
          <li key={c.id} className="flex items-center gap-2 px-2.5 py-1.5">
            <span className={cn('size-1.5 shrink-0 rounded-full', c.ok ? 'bg-success' : 'bg-destructive')} />
            <span className="w-16 shrink-0 text-muted-foreground">
              {formatDistanceToNowStrict(new Date(c.createdAt), { addSuffix: true })}
            </span>
            <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{JSON.stringify(c.input)}</span>
            <span className={cn('shrink-0 tabular-nums', c.ok ? 'text-muted-foreground' : 'text-destructive')}>
              {c.error ?? c.status} · {c.durationMs} ms
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
