import {
  AI_TOOL_AGENTS,
  type AiTool,
  type AiToolBody,
  type AiToolParam,
  type AiToolTestResult,
  aiToolBody,
} from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { Check, Play, Plus, Trash2, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { ViewTabs } from '@/components/data/view-tabs'
import { submitWith, useAppForm } from '@/components/form'
import { SecretValue } from '@/components/secret-value'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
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
  agents: t.agents,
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
      agents: ['sales'],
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
      agents: ['sales'],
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
      agents: ['sales'],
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
      agents: ['sales'],
    },
  },
]

const blankParam: AiToolParam = { name: '', description: '', type: 'string', required: true }

/** Inputs written into the address, like {tracking_number}; the customer's own details don't count. */
const addressInputs = (url: string) =>
  [...url.matchAll(/\{([a-z][a-zA-Z0-9_]*)\}/g)].map((m) => m[1] ?? '').filter((n) => n && !n.startsWith('customer'))

/** A new tool (with examples to start from) or a saved one, in a side panel. */
export function ToolDialog({ value, onClose }: { value: AiTool | ToolDraft | null; onClose: () => void }) {
  // An example picked in the panel starts the form over from it.
  const [picked, setPicked] = useState<ToolDraft>()
  const shown = picked ?? value
  const close = () => {
    setPicked(undefined)
    onClose()
  }
  return (
    <Sheet open={value !== null} onOpenChange={(open) => !open && close()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-xl">
        {shown && (
          <ToolForm
            key={'id' in shown ? (shown as AiTool).id : shown.name}
            value={shown}
            onPick={setPicked}
            onDone={close}
          />
        )}
      </SheetContent>
    </Sheet>
  )
}

// The server's rules; an empty secret keeps the saved one.
const toolForm = z.object({
  ...aiToolBody.omit({ secret: true, enabled: true }).shape,
  agents: z.array(z.enum(AI_TOOL_AGENTS)).min(1, 'Pick at least one'),
  secret: z.string().trim().max(500),
})

const AUTH_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'bearer', label: 'Token' },
  { value: 'apikey', label: 'Key in a header' },
  { value: 'basic', label: 'Username & password' },
]

function ToolForm({
  value,
  onPick,
  onDone,
}: {
  value: AiTool | ToolDraft
  onPick: (draft: ToolDraft) => void
  onDone: () => void
}) {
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
      toast.success(existing ? 'Saved' : 'Added. The AI can use it from the next message.')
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
      agents: start.agents ?? ['sales'],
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
  const missing = addressInputs(draft.url).filter((n) => !draft.params.some((p) => p.name === n))
  const pretty = (() => {
    if (!result?.body) return ''
    try {
      return JSON.stringify(JSON.parse(result.body), null, 2)
    } catch {
      return result.body
    }
  })()
  const keyLabel = draft.auth === 'basic' ? 'Username:password' : draft.auth === 'bearer' ? 'Token' : 'Key'

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex min-h-0 flex-1 flex-col">
        <SheetHeader className="border-b px-5 py-4">
          <SheetTitle>{existing ? draft.name || 'Your own API' : 'Your own API'}</SheetTitle>
          <SheetDescription className="sr-only">Let the AI read from or act in your own system.</SheetDescription>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto px-5 py-5">
          {!existing && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="me-1 text-xs text-muted-foreground">Start from</span>
              {EXAMPLES.map((e) => (
                <button
                  key={e.draft.name}
                  type="button"
                  onClick={() => onPick(e.draft)}
                  className={cn(
                    'rounded-full border px-2.5 py-0.5 text-xs transition-colors',
                    start.name === e.draft.name
                      ? 'border-foreground bg-foreground text-background'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  {e.draft.name}
                </button>
              ))}
            </div>
          )}

          <Step n={1} title="What it does">
            <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <form.AppField name="name">{(field) => <field.TextField label="Name" maxLength={60} />}</form.AppField>
              <form.Field name="kind">
                {(field) => (
                  <ViewTabs
                    label="What it does"
                    value={field.state.value}
                    onChange={(v) => field.handleChange(v)}
                    tabs={[
                      { value: 'lookup', label: 'Reads' },
                      { value: 'action', label: 'Changes, asks first' },
                    ]}
                  />
                )}
              </form.Field>
            </div>
            <form.AppField name="description">
              {(field) => (
                <field.TextareaField
                  label="When should the AI use it?"
                  className="[&_textarea]:min-h-16"
                  maxLength={600}
                  placeholder="When a customer asks where their parcel is. Needs the tracking number."
                />
              )}
            </form.AppField>
            <form.Field name="agents">
              {(field) => (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="me-1 text-[13px] font-medium">Used in</span>
                  {(
                    [
                      ['sales', 'Customer chats'],
                      ['assistant', 'Ask'],
                    ] as const
                  ).map(([agent, label]) => {
                    const on = field.state.value.includes(agent)
                    return (
                      <button
                        key={agent}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          field.handleChange(
                            on ? field.state.value.filter((a) => a !== agent) : [...field.state.value, agent],
                          )
                        }
                        className={cn(
                          'flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition-colors',
                          on ? 'border-primary bg-primary/5 text-foreground' : 'text-muted-foreground hover:bg-accent',
                        )}
                      >
                        {on && <Check className="size-3" />}
                        {label}
                      </button>
                    )
                  })}
                  {field.state.value.length === 0 && <span className="text-xs text-destructive">Pick one</span>}
                </div>
              )}
            </form.Field>
          </Step>

          <Step n={2} title="Connect">
            <form.Field
              name="url"
              listeners={{
                onChange: ({ value, fieldApi }) => {
                  if (value.trim() !== value) fieldApi.setValue(value.trim())
                },
              }}
            >
              {(field) => {
                const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
                return (
                  <Field data-invalid={invalid}>
                    <FieldLabel htmlFor="tool-url">Address</FieldLabel>
                    <div className="flex gap-2">
                      <form.Field name="method">
                        {(method) => (
                          <Select
                            value={method.state.value}
                            onValueChange={(v) => method.handleChange(v as AiToolBody['method'])}
                          >
                            <SelectTrigger aria-label="Method" className="w-22 shrink-0 font-mono text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="GET">GET</SelectItem>
                              <SelectItem value="POST">POST</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      </form.Field>
                      <Input
                        id="tool-url"
                        value={field.state.value}
                        placeholder="https://api.yourcourier.com/track/{tracking_number}"
                        title="Write an input as {name}. {customer.phone} is the customer’s own number."
                        onBlur={field.handleBlur}
                        onChange={(e) => field.handleChange(e.target.value)}
                        aria-invalid={invalid}
                        className="font-mono text-xs"
                      />
                    </div>
                    {invalid && <FieldError errors={field.state.meta.errors} />}
                  </Field>
                )
              }}
            </form.Field>

            <form.Field name="params" mode="array">
              {(params) => (
                <section className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium">Inputs</span>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={params.state.value.length >= 10}
                      onClick={() => params.pushValue(blankParam)}
                    >
                      <Plus data-icon="inline-start" />
                      Add
                    </Button>
                  </div>
                  {params.state.value.map((_, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: inputs are edited in place by position
                    <div key={i} className="flex items-center gap-1.5">
                      <form.Field name={`params[${i}].name`}>
                        {(field) => (
                          <Input
                            aria-label="Input name"
                            placeholder="name"
                            className="h-8 w-40 shrink-0 font-mono text-xs"
                            value={field.state.value}
                            onBlur={field.handleBlur}
                            onChange={(e) => field.handleChange(e.target.value.replace(/[^a-zA-Z0-9_]/g, '_'))}
                            aria-invalid={(field.state.meta.isBlurred || submitted) && !field.state.meta.isValid}
                          />
                        )}
                      </form.Field>
                      <form.Field name={`params[${i}].description`}>
                        {(field) => (
                          <Input
                            aria-label="What it is"
                            placeholder="What it is"
                            className="h-8 min-w-0 flex-1 text-xs"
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
                            <SelectTrigger aria-label="Type" size="sm" className="w-22 shrink-0 text-xs">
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
                  {missing.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => params.pushValue({ ...blankParam, name })}
                      className="flex items-center gap-1.5 self-start rounded-md px-1 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <Plus className="size-3" />
                      <code className="font-mono">{name}</code>
                    </button>
                  ))}
                </section>
              )}
            </form.Field>

            <div className={cn('grid gap-3', draft.auth !== 'none' && 'sm:grid-cols-[170px_1fr]')}>
              <form.AppField name="auth">
                {(field) => (
                  <field.SelectField
                    label="Login"
                    options={AUTH_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                  />
                )}
              </form.AppField>
              {draft.auth !== 'none' && (
                <div className={cn('grid gap-3', draft.auth === 'apikey' && 'grid-cols-[120px_1fr]')}>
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
                          </Field>
                        )
                      }}
                    </form.Field>
                  )}
                  {existing?.hasSecret && !editingKey ? (
                    <div className="flex flex-col gap-1.5">
                      <Label>{keyLabel}</Label>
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
                      {(field) => <field.PasswordField label={keyLabel} autoComplete="off" />}
                    </form.AppField>
                  )}
                </div>
              )}
            </div>
          </Step>

          <Step n={3} title="Try it">
            {(draft.params.some((p) => p.name) || usesPhone) && (
              <div className="grid gap-2 sm:grid-cols-2">
                {draft.params
                  .filter((p) => p.name)
                  .map((p) => (
                    <Input
                      key={p.name}
                      aria-label={`Sample ${p.name}`}
                      placeholder={p.description || p.name}
                      value={sample[p.name] ?? ''}
                      onChange={(e) => setSample((s) => ({ ...s, [p.name]: e.target.value }))}
                    />
                  ))}
                {usesPhone && (
                  <Input
                    aria-label="Sample customer phone"
                    placeholder="A customer’s phone"
                    value={sample['customer.phone'] ?? ''}
                    onChange={(e) => setSample((s) => ({ ...s, 'customer.phone': e.target.value }))}
                  />
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!ready || test.isPending}
                onClick={() => test.mutate()}
              >
                {test.isPending ? <Spinner data-icon="inline-start" /> : <Play data-icon="inline-start" />}
                {draft.kind === 'action' ? 'Send a real test' : 'Try it'}
              </Button>
              {result && (
                <span
                  className={cn(
                    'flex items-center gap-1.5 text-xs font-medium tabular-nums',
                    result.ok ? 'text-success-foreground' : 'text-destructive',
                  )}
                >
                  <span className={cn('size-1.5 rounded-full', result.ok ? 'bg-success' : 'bg-destructive')} />
                  {result.ok ? 'Worked' : (result.error ?? 'Failed')}
                  <span className="font-normal text-muted-foreground">· {result.durationMs} ms</span>
                </span>
              )}
            </div>
            {result && pretty && (
              <pre className="max-h-64 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-[11px] whitespace-pre-wrap">
                {pretty.slice(0, 6000)}
              </pre>
            )}
          </Step>

          {existing && <RecentCalls id={existing.id} />}
          <form.FormError error={save.error} />
        </div>

        <SheetFooter className="flex-row items-center justify-between border-t px-5 py-3">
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
            <form.SubmitButton>{existing ? 'Save' : 'Add'}</form.SubmitButton>
          </div>
        </SheetFooter>
      </form>
    </form.AppForm>
  )
}

/** One numbered part of the form. */
function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <span className="flex size-5 items-center justify-center rounded-full bg-muted text-[11px] font-semibold tabular-nums text-muted-foreground">
          {n}
        </span>
        {title}
      </h3>
      <div className="flex flex-col gap-4 ps-7">{children}</div>
    </section>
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
