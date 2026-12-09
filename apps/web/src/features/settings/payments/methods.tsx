import {
  describeAdvance,
  describePaymentMethod,
  type PaymentMethodInput,
  type PaymentMethodItem,
  type PaymentMethodKind,
  paymentMethodBody,
} from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote, Landmark, type LucideIcon, Plus, QrCode, Wallet } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ImagePick } from '@/components/image-pick'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  createPaymentMethod,
  deletePaymentMethod,
  paymentSettingsQuery,
  updatePaymentMethod,
  workspaceQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { Section } from './section'

type Text = 'name' | 'holder' | 'account'

export const KIND: Record<
  PaymentMethodKind,
  {
    title: string
    desc: string
    icon: LucideIcon
    tint: string
    /** The name a new one starts with; empty when the owner must type it. */
    name: string
    /** The fields this kind asks for, in order, with their labels and examples. */
    fields: { key: Text; label: string; placeholder: string; optional?: boolean }[]
    qr?: boolean
    add?: string
    note: string
  }
> = {
  cash: {
    title: 'Cash on delivery',
    desc: 'Customers pay when it arrives.',
    icon: Banknote,
    tint: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    name: 'Cash on delivery',
    fields: [],
    note: 'e.g. Exact change helps.',
  },
  qr: {
    title: 'QR code',
    desc: 'Fonepay, UPI, Pix or any other QR.',
    icon: QrCode,
    tint: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
    name: '',
    fields: [{ key: 'name', label: 'Name', placeholder: 'e.g. Fonepay' }],
    qr: true,
    add: 'Add another QR code',
    note: 'e.g. Send us the screenshot after paying.',
  },
  bank: {
    title: 'Bank transfer',
    desc: 'Customers send money to your account.',
    icon: Landmark,
    tint: 'bg-violet-500/12 text-violet-600 dark:text-violet-400',
    name: '',
    fields: [
      { key: 'name', label: 'Bank', placeholder: 'e.g. Nabil Bank' },
      { key: 'holder', label: 'Account name', placeholder: 'e.g. Rivera Traders', optional: true },
      { key: 'account', label: 'Account number', placeholder: 'Account number or IBAN' },
    ],
    add: 'Add another account',
    note: 'e.g. Use your order number as the remark.',
  },
  other: {
    title: 'Wallet or other',
    desc: 'A wallet ID or number, like eSewa ID, PayPal or M-Pesa.',
    icon: Wallet,
    tint: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
    name: '',
    fields: [
      { key: 'name', label: 'Wallet', placeholder: 'e.g. PayPal' },
      { key: 'account', label: 'ID or number', placeholder: 'e.g. 9801234567' },
      { key: 'holder', label: 'Name on it', placeholder: 'e.g. Rivera Traders', optional: true },
    ],
    add: 'Add another wallet',
    note: 'e.g. Send us the screenshot after paying.',
  },
}

const blank = (kind: PaymentMethodKind): PaymentMethodInput => ({
  kind,
  name: KIND[kind].name,
  holder: null,
  account: null,
  qrImage: null,
  advance: null,
  instructions: '',
  enabled: true,
})

export const KindIcon = ({ kind, className }: { kind: PaymentMethodKind; className?: string }) => {
  const { icon: Icon, tint } = KIND[kind]
  return (
    <span className={cn('grid size-9 shrink-0 place-items-center rounded-lg', tint, className)}>
      <Icon className="size-4" />
    </span>
  )
}

/**
 * One kind of payment the shop takes directly (cash, QR code, bank, wallet): a switch for the kind, and its
 * entries edited in place. Switching on with nothing saved opens the first one; cash needs nothing more.
 */
export function KindSection({
  kind,
  methods,
  canEdit,
}: {
  kind: PaymentMethodKind
  methods: PaymentMethodItem[]
  canEdit: boolean
}) {
  const queryClient = useQueryClient()
  const config = KIND[kind]
  const [adding, setAdding] = useState(false)
  const refresh = () => queryClient.invalidateQueries({ queryKey: paymentSettingsQuery.queryKey })
  const on = methods.some((m) => m.enabled)
  const toggle = useMutation({
    mutationFn: async (enabled: boolean) => {
      if (enabled && methods.length === 0) await createPaymentMethod(blank(kind))
      else await Promise.all(methods.map((m) => updatePaymentMethod(m.id, { ...m, enabled })))
    },
    onSuccess: refresh,
    onError: (err) => toast.error(err.message),
  })
  const shown = toggle.isPending ? Boolean(toggle.variables) : on || adding

  function flip(next: boolean) {
    // Nothing to switch on yet: open the form; saving it switches the kind on.
    if (next && methods.length === 0 && kind !== 'cash') return setAdding(true)
    if (!next) setAdding(false)
    toggle.mutate(next)
  }

  return (
    <Section
      icon={<KindIcon kind={kind} />}
      title={config.title}
      desc={config.desc}
      tag="You confirm"
      on={shown}
      canEdit={canEdit}
      busy={toggle.isPending}
      onToggle={flip}
    >
      {shown && (
        <div className="flex flex-col divide-y">
          {methods.map((m) => (
            <Entry key={m.id} method={m} canEdit={canEdit} solo={kind === 'cash'} />
          ))}
          {adding && (
            <div className="py-3">
              <MethodForm initial={blank(kind)} onDone={() => setAdding(false)} />
            </div>
          )}
          {canEdit && config.add && !adding && methods.length > 0 && (
            <div className="py-2">
              <Button size="sm" variant="ghost" className="-ml-2 text-xs" onClick={() => setAdding(true)}>
                <Plus data-icon="inline-start" />
                {config.add}
              </Button>
            </div>
          )}
        </div>
      )}
    </Section>
  )
}

/** One saved method: what customers are told, editable in place. */
function Entry({ method, canEdit, solo }: { method: PaymentMethodItem; canEdit: boolean; solo: boolean }) {
  const queryClient = useQueryClient()
  const currency = useQuery(workspaceQuery).data?.currency ?? ''
  const [editing, setEditing] = useState(false)
  const remove = useMutation({
    mutationFn: () => deletePaymentMethod(method.id),
    onSuccess: () => {
      toast.success(`${method.name} removed`)
      void queryClient.invalidateQueries({ queryKey: paymentSettingsQuery.queryKey })
    },
    onError: (err) => toast.error(err.message),
  })

  if (editing) {
    return (
      <div className="py-3">
        <MethodForm id={method.id} initial={method} onDone={() => setEditing(false)} />
      </div>
    )
  }
  const cash = method.kind === 'cash'
  const cashLine = [method.advance && describeAdvance(method.advance, currency), method.instructions]
    .filter(Boolean)
    .join(' · ')
  const details = [method.holder, method.account].filter(Boolean).join(' · ')
  return (
    <div className="flex items-center gap-3 py-2.5">
      {method.qrImage && (
        <img src={method.qrImage} alt="" className="size-10 shrink-0 rounded-md border bg-white object-contain p-0.5" />
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {!cash && <span className="truncate text-[13px] font-medium">{method.name}</span>}
        <span className={cn('truncate text-xs', cash ? 'text-foreground' : 'text-muted-foreground')}>
          {cash
            ? cashLine || 'No advance, no note'
            : [details, method.instructions].filter(Boolean).join(' · ') || describePaymentMethod(method)}
        </span>
      </div>
      {canEdit && (
        <div className="flex shrink-0 gap-1">
          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditing(true)}>
            Edit
          </Button>
          {!solo && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs text-muted-foreground"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              Remove
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

/** The fields one kind asks for, saved in place. */
function MethodForm({ id, initial, onDone }: { id?: string; initial: PaymentMethodInput; onDone: () => void }) {
  const queryClient = useQueryClient()
  const config = KIND[initial.kind]
  const [value, setValue] = useState(initial)
  // Typed as text so "12." survives while typing; numbers on save.
  const [advance, setAdvance] = useState({
    on: Boolean(initial.advance),
    type: initial.advance?.type ?? ('fixed' as const),
    value: initial.advance ? String(initial.advance.value) : '',
    minTotal: initial.advance?.minTotal ? String(initial.advance.minTotal) : '',
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const set = (patch: Partial<PaymentMethodInput>) => setValue((v) => ({ ...v, ...patch }))
  const save = useMutation({
    mutationFn: async (body: PaymentMethodInput) => {
      if (id) await updatePaymentMethod(id, body)
      else await createPaymentMethod(body)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: paymentSettingsQuery.queryKey })
      onDone()
    },
    onError: (err) => toast.error(err.message),
  })

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const parsed = paymentMethodBody.safeParse({
      ...value,
      holder: value.holder?.trim() || null,
      account: value.account?.trim() || null,
      advance:
        value.kind === 'cash' && advance.on
          ? { type: advance.type, value: Number(advance.value) || 0, minTotal: Number(advance.minTotal) || null }
          : null,
    })
    if (!parsed.success) {
      // Advance problems show under the advance fields ("advance.value" → "value").
      return setErrors(
        Object.fromEntries(
          parsed.error.issues.map((i) => [String(i.path[i.path[0] === 'advance' ? 1 : 0] ?? i.path[0]), i.message]),
        ),
      )
    }
    setErrors({})
    save.mutate(parsed.data)
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      {config.fields.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {config.fields.map((f, i) => (
            <Field key={f.key} className={config.fields.length === 1 ? 'sm:col-span-2' : undefined}>
              <FieldLabel htmlFor={`m-${f.key}`}>
                {f.label}
                {f.optional && <span className="font-normal text-muted-foreground">Optional</span>}
              </FieldLabel>
              <Input
                id={`m-${f.key}`}
                autoFocus={i === 0}
                maxLength={f.key === 'name' ? 60 : 80}
                placeholder={f.placeholder}
                value={value[f.key] ?? ''}
                aria-invalid={Boolean(errors[f.key])}
                onChange={(e) => set({ [f.key]: e.target.value })}
              />
              {errors[f.key] && <FieldError>{errors[f.key]}</FieldError>}
            </Field>
          ))}
        </div>
      )}
      {value.kind === 'cash' && (
        <AdvanceFields
          advance={advance}
          onChange={(patch) => setAdvance((a) => ({ ...a, ...patch }))}
          error={errors.value}
        />
      )}
      {config.qr && (
        <Field>
          <FieldLabel>QR code</FieldLabel>
          <ImagePick label="Upload QR code" value={value.qrImage} onChange={(qrImage) => set({ qrImage })} />
          {errors.qrImage && <FieldError>{errors.qrImage}</FieldError>}
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor="m-note">
          Note for customers<span className="font-normal text-muted-foreground">Optional</span>
        </FieldLabel>
        <Textarea
          id="m-note"
          rows={2}
          maxLength={400}
          autoFocus={config.fields.length === 0}
          placeholder={config.note}
          value={value.instructions}
          onChange={(e) => set({ instructions: e.target.value })}
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending && <Spinner data-icon="inline-start" />}
          Save
        </Button>
      </div>
    </form>
  )
}

type AdvanceDraft = { on: boolean; type: 'fixed' | 'percent'; value: string; minTotal: string }

/** Cash on delivery: an optional advance first, a fixed amount or a share of the order, maybe only on big orders. */
function AdvanceFields({
  advance,
  onChange,
  error,
}: {
  advance: AdvanceDraft
  onChange: (patch: Partial<AdvanceDraft>) => void
  error?: string
}) {
  const currency = useQuery(workspaceQuery).data?.currency ?? ''
  const digits = (v: string) => v.replace(/[^\d.]/g, '')
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="adv-on" className="flex flex-col text-[13px] font-medium">
          Ask for an advance first
          <span className="text-xs font-normal text-muted-foreground">The rest is paid on delivery.</span>
        </label>
        <Switch id="adv-on" checked={advance.on} onCheckedChange={(on) => onChange({ on })} />
      </div>
      {advance.on && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="adv-value">Advance</FieldLabel>
            <div className="flex gap-1.5">
              <Input
                id="adv-value"
                inputMode="decimal"
                autoFocus
                className="bg-background"
                placeholder={advance.type === 'fixed' ? '500' : '20'}
                value={advance.value}
                aria-invalid={Boolean(error)}
                onChange={(e) => onChange({ value: digits(e.target.value) })}
              />
              <div className="flex shrink-0 rounded-md border bg-background p-0.5">
                {(['fixed', 'percent'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={advance.type === t}
                    onClick={() => onChange({ type: t })}
                    className={cn(
                      'rounded-[5px] px-2 text-xs font-medium transition-colors',
                      advance.type === t ? 'bg-muted text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {t === 'fixed' ? currency || 'Amount' : '%'}
                  </button>
                ))}
              </div>
            </div>
            {error && <FieldError>{error}</FieldError>}
          </Field>
          <Field>
            <FieldLabel htmlFor="adv-min">
              Only for orders over<span className="font-normal text-muted-foreground">Optional</span>
            </FieldLabel>
            <Input
              id="adv-min"
              inputMode="decimal"
              className="bg-background"
              placeholder="Every order"
              value={advance.minTotal}
              onChange={(e) => onChange({ minTotal: digits(e.target.value) })}
            />
          </Field>
        </div>
      )}
    </div>
  )
}
