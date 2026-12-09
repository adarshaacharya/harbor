import {
  type DiscountCode,
  type DiscountKind,
  discountCodeBody,
  formatMoney,
  type PointsCard,
  type ReferralOffer,
  type StampCard,
} from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal, Pencil, Plus, TicketPercent, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { FieldGroup } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { PickProducts } from '@/features/artifacts/pick-products'
import { useAbility } from '@/hooks/use-ability'
import {
  deleteDiscountCode,
  discountCodesQuery,
  pointsCardQuery,
  referralQuery,
  saveDiscountCode,
  savePointsCard,
  saveReferral,
  saveStampCard,
  stampCardQuery,
  workspaceQuery,
} from '@/lib/api'
import { ContentSection } from '../components/content-section'

const rules = discountCodeBody.shape
// The server's rules, with the fields a person types: blank means no limit or no end.
const codeForm = z
  .object({
    code: rules.code,
    kind: rules.kind,
    value: z.number({ error: 'Enter an amount' }).positive('More than 0').max(1_000_000),
    minOrder: z.number().min(0).max(1_000_000).or(z.literal('')),
    maxUses: z.number().int().min(1).max(1_000_000).or(z.literal('')),
    perCustomer: z.number({ error: 'Enter a number' }).int().min(1).max(1000),
    endsOn: z.string(),
    note: rules.note,
    enabled: z.boolean(),
    products: z.array(z.string()),
  })
  .refine((v) => v.kind !== 'percent' || v.value <= 100, { message: '100% at most', path: ['value'] })

const isEnded = (c: DiscountCode) => c.endsAt !== null && new Date(c.endsAt) < new Date()

/** The shop's own discount codes: the owner makes them, the AI checks and applies the one a customer names. */
export function SettingsDiscounts() {
  const { data: codes = [], isPending } = useQuery(discountCodesQuery)
  const { data: shop } = useQuery(workspaceQuery)
  const currency = shop?.currency ?? 'USD'
  const canManage = useAbility().can('update', 'Workspace')
  const [editing, setEditing] = useState<DiscountCode | 'new' | null>(null)

  return (
    <ContentSection
      title="Discount codes"
      desc="Codes customers can use when they order in chat. The AI checks each one before it applies it."
      action={
        canManage && (
          <Button size="sm" onClick={() => setEditing('new')}>
            <Plus data-icon="inline-start" />
            New code
          </Button>
        )
      }
    >
      <div className="grid gap-3 md:grid-cols-2">
        <ReferFriend currency={currency} canManage={canManage} />
        <StampCardSection currency={currency} canManage={canManage} />
        <PointsSection currency={currency} canManage={canManage} />
      </div>
      {isPending && <Skeleton className="h-32 w-full" />}
      {!isPending && codes.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TicketPercent />
            </EmptyMedia>
            <EmptyTitle>No codes yet</EmptyTitle>
            <EmptyDescription>Add one like “DASHAIN10” for 10% off.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {codes.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {codes.map((code) => (
            <CodeRow
              key={code.id}
              code={code}
              currency={currency}
              canManage={canManage}
              onEdit={() => setEditing(code)}
            />
          ))}
        </ul>
      )}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          {editing !== null && (
            <CodeForm
              key={editing === 'new' ? 'new' : editing.id}
              code={editing === 'new' ? null : editing}
              currency={currency}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </ContentSection>
  )
}

function offText(c: Pick<DiscountCode, 'kind' | 'value'>, currency: string) {
  return c.kind === 'percent' ? `${c.value}% off` : `${formatMoney(c.value, currency)} off`
}

function CodeRow({
  code,
  currency,
  canManage,
  onEdit,
}: {
  code: DiscountCode
  currency: string
  canManage: boolean
  onEdit: () => void
}) {
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () => deleteDiscountCode(code.id),
    onSuccess: () => {
      toast.success(`Deleted ${code.code}`)
      void queryClient.invalidateQueries({ queryKey: ['discounts'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const detail = [
    offText(code, currency),
    code.minOrder > 0 && `over ${formatMoney(code.minOrder, currency)}`,
    code.contact && `only ${code.contact.name ?? 'one customer'}`,
    code.endsAt && `until ${new Date(code.endsAt).toLocaleDateString()}`,
  ]
    .filter(Boolean)
    .join(' · ')
  const state = !code.enabled
    ? 'Off'
    : isEnded(code)
      ? 'Ended'
      : code.maxUses && code.used >= code.maxUses
        ? 'Used up'
        : null

  return (
    <li className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-2 truncate font-medium font-mono">
          {code.code}
          {state && (
            <Badge variant="outline" className="font-sans">
              {state}
            </Badge>
          )}
        </span>
        <span className="truncate text-xs text-muted-foreground">{detail}</span>
      </div>
      <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        {code.used}
        {code.maxUses ? ` of ${code.maxUses}` : ''} used
      </span>
      {canManage && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${code.code}`} className="size-7">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onEdit}>
              <Pencil />
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => remove.mutate()}>
              <Trash2 />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  )
}

function CodeForm({ code, currency, onDone }: { code: DiscountCode | null; currency: string; onDone: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (body: Parameters<typeof saveDiscountCode>[0]) => saveDiscountCode(body, code?.id),
    onSuccess: (saved) => {
      toast.success(code ? 'Code saved' : `Added ${saved.code}`)
      void queryClient.invalidateQueries({ queryKey: ['discounts'] })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      code: code?.code ?? '',
      kind: code?.kind ?? 'percent',
      value: code?.value ?? ('' as number | ''),
      minOrder: code?.minOrder || ('' as number | ''),
      maxUses: code?.maxUses ?? ('' as number | ''),
      perCustomer: code?.perCustomer ?? 1,
      endsOn: code?.endsAt ? code.endsAt.slice(0, 10) : '',
      note: code?.note ?? '',
      enabled: code?.enabled ?? true,
      products: code?.products ?? [],
    },
    validators: { onChange: codeForm },
    onSubmit: ({ value: v }) =>
      save.mutateAsync({
        code: v.code.trim().toUpperCase(),
        kind: v.kind,
        value: Number(v.value),
        minOrder: v.minOrder === '' ? 0 : v.minOrder,
        maxUses: v.maxUses === '' ? null : v.maxUses,
        perCustomer: v.perCustomer,
        contactId: code?.contact?.id ?? null,
        // The end of that day, so a code "until the 15th" still works on the 15th.
        endsAt: v.endsOn ? new Date(`${v.endsOn}T23:59:59`).toISOString() : null,
        enabled: v.enabled,
        note: v.note.trim(),
        products: v.products,
      }),
  })

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5 text-[13px]">
        <DialogHeader>
          <DialogTitle className="text-[15px]">{code ? `Edit ${code.code}` : 'New code'}</DialogTitle>
        </DialogHeader>
        <FieldGroup>
          <form.AppField name="code">
            {(f) => <f.TextField label="Code" maxLength={40} placeholder="DASHAIN10" className="uppercase" />}
          </form.AppField>
          <div className="grid grid-cols-2 gap-3">
            <form.AppField name="kind">
              {(f) => (
                <f.SelectField
                  label="Takes off"
                  options={[
                    { value: 'percent', label: 'A percent' },
                    { value: 'amount', label: `An amount (${currency})` },
                  ]}
                />
              )}
            </form.AppField>
            <form.Subscribe selector={(s) => s.values.kind}>
              {(kind) => (
                <form.AppField name="value">
                  {(f) => (
                    <f.TextField
                      label={kind === 'percent' ? 'Percent' : 'Amount'}
                      type="number"
                      min={0}
                      placeholder={kind === 'percent' ? '10' : '200'}
                    />
                  )}
                </form.AppField>
              )}
            </form.Subscribe>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <form.AppField name="minOrder">
              {(f) => <f.TextField label="Items over" type="number" min={0} placeholder="Any total" />}
            </form.AppField>
            <form.AppField name="endsOn">{(f) => <f.TextField label="Until" type="date" />}</form.AppField>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <form.AppField name="maxUses">
              {(f) => <f.TextField label="Uses in all" type="number" min={1} placeholder="No limit" />}
            </form.AppField>
            <form.AppField name="perCustomer">
              {(f) => <f.TextField label="Uses per customer" type="number" min={1} />}
            </form.AppField>
          </div>
          <form.Field name="products">
            {(f) => (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="code-products" className="font-medium text-foreground">
                  Bought together
                </label>
                <PickProducts
                  id="code-products"
                  value={f.state.value}
                  onChange={f.handleChange}
                  max={5}
                  placeholder="Any products"
                  className="h-9 flex-none"
                />
                <span className="text-xs text-muted-foreground">
                  Optional. Works only when the order has all of these: a bundle.
                </span>
              </div>
            )}
          </form.Field>
          <form.AppField name="note">
            {(f) => (
              <f.TextField
                label="What it’s for"
                maxLength={300}
                placeholder="Dashain sale, posted on Instagram"
                description="Optional. The AI reads it."
              />
            )}
          </form.AppField>
          <form.AppField name="enabled">{(f) => <f.SwitchField label="On" />}</form.AppField>
        </FieldGroup>
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" size="sm" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton size="sm">{code ? 'Save' : 'Add code'}</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}

/**
 * Refer a friend (ReferralCandy's): each customer can ask the AI for their own code; a friend's first order gets
 * the friend offer, and the customer's thank-you waits for you on Today.
 */
function ReferFriend({ currency, canManage }: { currency: string; canManage: boolean }) {
  const queryClient = useQueryClient()
  const { data } = useQuery(referralQuery)
  const save = useMutation({
    mutationFn: (offer: ReferralOffer | null) => saveReferral(offer),
    onSuccess: ({ offer }) => {
      queryClient.setQueryData(referralQuery.queryKey, { offer })
      toast.success(offer ? 'Refer a friend is on' : 'Refer a friend is off')
    },
    onError: (err) => toast.error(err.message),
  })
  if (!data) return <Skeleton className="h-20 w-full" />
  return (
    <ReferFriendForm
      key={JSON.stringify(data.offer)}
      offer={data.offer}
      currency={currency}
      canManage={canManage}
      onSave={(o) => save.mutate(o)}
      saving={save.isPending}
    />
  )
}

function ReferFriendForm({
  offer,
  currency,
  canManage,
  onSave,
  saving,
}: {
  offer: ReferralOffer | null
  currency: string
  canManage: boolean
  onSave: (offer: ReferralOffer | null) => void
  saving: boolean
}) {
  const [on, setOn] = useState(Boolean(offer))
  const [friend, setFriend] = useState(offer?.friend ?? { kind: 'percent' as DiscountKind, value: 10 })
  const [reward, setReward] = useState(offer?.reward ?? { kind: 'amount' as DiscountKind, value: 200 })
  const changed = JSON.stringify(on ? { friend, reward } : null) !== JSON.stringify(offer)
  return (
    <section aria-label="Refer a friend" className="flex flex-col gap-3 rounded-xl border p-4 text-[13px]">
      <div className="flex items-center gap-3">
        <span className="flex-1 font-medium">Refer a friend</span>
        <Switch checked={on} onCheckedChange={setOn} disabled={!canManage} aria-label="Refer a friend on" />
      </div>
      {on && (
        <>
          <OffField
            label="Friend’s first order"
            off={friend}
            onChange={setFriend}
            currency={currency}
            disabled={!canManage}
          />
          <OffField
            label="Thank-you for them"
            off={reward}
            onChange={setReward}
            currency={currency}
            disabled={!canManage}
          />
          <p className="text-xs text-muted-foreground">
            Customers ask the AI for their code. Each thank-you waits for you on Today.
          </p>
        </>
      )}
      {canManage && (
        <Button
          size="sm"
          className="self-start"
          disabled={!changed || saving || (on && !(validOff(friend) && validOff(reward)))}
          onClick={() => onSave(on ? { friend, reward } : null)}
        >
          Save
        </Button>
      )}
    </section>
  )
}

type Off = { kind: DiscountKind; value: number }
const validOff = (o: Off) => o.value > 0 && (o.kind !== 'percent' || o.value <= 100)

/** What a thank-you or offer takes off: a number and whether it's a percent or an amount. */
function OffField({
  label,
  off,
  onChange,
  currency,
  disabled,
}: {
  label: string
  off: Off
  onChange: (off: Off) => void
  currency: string
  disabled: boolean
}) {
  return (
    <label className="flex items-center gap-2">
      <span className="w-36 shrink-0 text-muted-foreground">{label}</span>
      <input
        type="number"
        min={1}
        aria-label={`${label} amount`}
        value={off.value || ''}
        disabled={disabled}
        onChange={(e) => onChange({ ...off, value: Number(e.target.value) })}
        className="h-8 w-20 rounded-md border bg-background px-2 text-end tabular-nums"
      />
      <select
        aria-label={`${label} kind`}
        value={off.kind}
        disabled={disabled}
        onChange={(e) => onChange({ ...off, kind: e.target.value as DiscountKind })}
        className="h-8 rounded-md border bg-background px-2"
      >
        <option value="percent">% off</option>
        <option value="amount">{currency} off</option>
      </select>
    </label>
  )
}

/** A stamp card (Kyte's, Smile.io's): every Nth order, a thank-you that waits for you on Today. */
function StampCardSection({ currency, canManage }: { currency: string; canManage: boolean }) {
  const queryClient = useQueryClient()
  const { data } = useQuery(stampCardQuery)
  const save = useMutation({
    mutationFn: (card: StampCard | null) => saveStampCard(card),
    onSuccess: ({ card }) => {
      queryClient.setQueryData(stampCardQuery.queryKey, { card })
      toast.success(card ? 'Stamp card is on' : 'Stamp card is off')
    },
    onError: (err) => toast.error(err.message),
  })
  if (!data) return <Skeleton className="h-20 w-full" />
  return (
    <StampCardForm
      key={JSON.stringify(data.card)}
      card={data.card}
      currency={currency}
      canManage={canManage}
      onSave={(c) => save.mutate(c)}
      saving={save.isPending}
    />
  )
}

function StampCardForm({
  card,
  currency,
  canManage,
  onSave,
  saving,
}: {
  card: StampCard | null
  currency: string
  canManage: boolean
  onSave: (card: StampCard | null) => void
  saving: boolean
}) {
  const [on, setOn] = useState(Boolean(card))
  const [orders, setOrders] = useState(card?.orders ?? 5)
  const [reward, setReward] = useState<Off>(card?.reward ?? { kind: 'percent', value: 10 })
  const next = on ? { orders, reward } : null
  const changed = JSON.stringify(next) !== JSON.stringify(card)
  return (
    <section aria-label="Stamp card" className="flex flex-col gap-3 rounded-xl border p-4 text-[13px]">
      <div className="flex items-center gap-3">
        <span className="flex-1 font-medium">Stamp card</span>
        <Switch checked={on} onCheckedChange={setOn} disabled={!canManage} aria-label="Stamp card on" />
      </div>
      {on && (
        <>
          <label className="flex items-center gap-2">
            <span className="w-36 shrink-0 text-muted-foreground">Every</span>
            <input
              type="number"
              min={2}
              max={50}
              aria-label="Orders per thank-you"
              value={orders || ''}
              disabled={!canManage}
              onChange={(e) => setOrders(Number(e.target.value))}
              className="h-8 w-20 rounded-md border bg-background px-2 text-end tabular-nums"
            />
            <span className="text-muted-foreground">orders</span>
          </label>
          <OffField label="Thank-you" off={reward} onChange={setReward} currency={currency} disabled={!canManage} />
          <p className="text-xs text-muted-foreground">Each thank-you waits for you on Today.</p>
        </>
      )}
      {canManage && (
        <Button
          size="sm"
          className="self-start"
          disabled={!changed || saving || (on && !(orders >= 2 && orders <= 50 && validOff(reward)))}
          onClick={() => onSave(next)}
        >
          Save
        </Button>
      )}
    </section>
  )
}

/**
 * Points (Manifest's Reward Point Finder): one point for every amount spent on confirmed orders, each worth an
 * amount off later. The AI tells customers their points; using them waits for you on Today, every time.
 */
function PointsSection({ currency, canManage }: { currency: string; canManage: boolean }) {
  const queryClient = useQueryClient()
  const { data } = useQuery(pointsCardQuery)
  const save = useMutation({
    mutationFn: (card: PointsCard | null) => savePointsCard(card),
    onSuccess: ({ card }) => {
      queryClient.setQueryData(pointsCardQuery.queryKey, { card })
      toast.success(card ? 'Points are on' : 'Points are off')
    },
    onError: (err) => toast.error(err.message),
  })
  if (!data) return <Skeleton className="h-20 w-full" />
  return (
    <PointsForm
      key={JSON.stringify(data.card)}
      card={data.card}
      currency={currency}
      canManage={canManage}
      onSave={(c) => save.mutate(c)}
      saving={save.isPending}
    />
  )
}

function PointsForm({
  card,
  currency,
  canManage,
  onSave,
  saving,
}: {
  card: PointsCard | null
  currency: string
  canManage: boolean
  onSave: (card: PointsCard | null) => void
  saving: boolean
}) {
  const [on, setOn] = useState(Boolean(card))
  const [per, setPer] = useState(card?.per ?? 100)
  const [worth, setWorth] = useState(card?.worth ?? 1)
  const next = on ? { per, worth } : null
  const changed = JSON.stringify(next) !== JSON.stringify(card)
  const number = (label: string, value: number, set: (n: number) => void) => (
    <input
      type="number"
      min={0}
      step="any"
      aria-label={label}
      value={value || ''}
      disabled={!canManage}
      onChange={(e) => set(Number(e.target.value))}
      className="h-8 w-24 rounded-md border bg-background px-2 text-end tabular-nums"
    />
  )
  return (
    <section aria-label="Points" className="flex flex-col gap-3 rounded-xl border p-4 text-[13px]">
      <div className="flex items-center gap-3">
        <span className="flex-1 font-medium">Points</span>
        <Switch checked={on} onCheckedChange={setOn} disabled={!canManage} aria-label="Points on" />
      </div>
      {on && (
        <>
          <label className="flex items-center gap-2">
            <span className="w-36 shrink-0 text-muted-foreground">1 point for every</span>
            {number('Spent per point', per, setPer)}
            <span className="text-muted-foreground">{currency} spent</span>
          </label>
          <label className="flex items-center gap-2">
            <span className="w-36 shrink-0 text-muted-foreground">Each point is worth</span>
            {number('Worth of a point', worth, setWorth)}
            <span className="text-muted-foreground">{currency} off</span>
          </label>
          <p className="text-xs text-muted-foreground">Using points waits for you on Today.</p>
        </>
      )}
      {canManage && (
        <Button
          size="sm"
          className="self-start"
          disabled={!changed || saving || (on && !(per > 0 && worth > 0))}
          onClick={() => onSave(next)}
        >
          Save
        </Button>
      )}
    </section>
  )
}
