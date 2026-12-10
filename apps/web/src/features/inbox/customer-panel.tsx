import {
  type CustomerProfile,
  type FactSource,
  factKey,
  formatMoney,
  type LedgerItem,
  samePhone,
  type UpdateContactBody,
  updateContactBody,
} from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { format } from 'date-fns'
import { Ban, Bell, Brain, CalendarClock, Check, HandCoins, Link2, Lock, Pencil, ShoppingBag } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAbility } from '@/hooks/use-ability'
import {
  blockContact,
  contactQuery,
  customerBalanceQuery,
  receiveFromCustomer,
  remindCustomers,
  statementLink,
  suggestReplyFor,
  updateContact,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { BuyingSummary, StageBadges } from '../customers/insights-card'
import { ContactAvatar, channelMeta } from './channel'
import { useComposerDraft } from './composer-draft'

/**
 * Customer memory: what the AI and the team know about this person. `withHeader` false leaves out the name,
 * phone and email for places that already show them (the customer sheet).
 */
export function CustomerPanel({
  contactId,
  conversationId,
  withHeader = true,
}: {
  contactId: string
  /** The chat open beside the panel; Remind drafts into its composer. */
  conversationId?: string
  withHeader?: boolean
}) {
  const { data: profile, isPending } = useQuery(contactQuery(contactId))
  const [editing, setEditing] = useState(false)

  if (isPending || !profile) {
    return (
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }

  return editing ? (
    <ProfileForm profile={profile} onDone={() => setEditing(false)} />
  ) : (
    <ProfileView
      profile={profile}
      conversationId={conversationId}
      withHeader={withHeader}
      onEdit={() => setEditing(true)}
    />
  )
}

/** Where a fact came from, e.g. "WhatsApp · 3 Nov" or "Team · 2 Sep". */
function sourceLabel(source: FactSource | undefined) {
  if (!source) return null
  return `${source.channel ? channelMeta[source.channel].label : 'Team'} · ${format(new Date(source.at), 'd MMM')}`
}

function Source({ source }: { source: FactSource | undefined }) {
  const label = sourceLabel(source)
  return label ? <span className="text-[11.5px] whitespace-nowrap text-faint-foreground">{label}</span> : null
}

/** A phone or email the customer's own channel proves: the WhatsApp number or email address they write from. */
function Proven({ by }: { by: string }) {
  return (
    <span className="flex items-center gap-0.5 text-[11.5px] font-medium whitespace-nowrap text-success-foreground">
      <Check className="size-3" />
      {by}
    </span>
  )
}

function Row({
  label,
  value,
  locked,
  hint,
}: {
  label: string
  value?: string | null
  locked?: boolean
  /** Where it came from, or how it's proven. */
  hint?: ReactNode
}) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr_auto] items-baseline gap-2 py-1">
      <dt className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
        <span className="truncate">{label}</span>
        {locked && <Lock aria-label="Private" className="size-3 shrink-0" />}
      </dt>
      <dd className="min-w-0 text-[13px] break-words">{value || <span className="text-faint-foreground">—</span>}</dd>
      {value ? hint : null}
    </div>
  )
}

/** Remembered facts as chips, each with where and when it was said under it. */
function Chips({ label, values }: { label: string; values: { text: string; source?: FactSource }[] }) {
  if (values.length === 0) return null
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <ul aria-label={label} className="flex flex-wrap gap-1">
        {values.map((v) => (
          <li key={v.text} className="flex flex-col rounded-md border px-2 py-0.5 leading-snug">
            <span className="text-[12.5px]">{v.text}</span>
            <Source source={v.source} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function ProfileView({
  profile,
  conversationId,
  withHeader,
  onEdit,
}: {
  profile: CustomerProfile
  conversationId?: string
  withHeader: boolean
  onEdit: () => void
}) {
  const a = profile.attributes
  const src = a.sources ?? {}
  const name = profile.name ?? profile.phone ?? 'Unknown'
  const sizes = Object.entries(a.sizes ?? {}).map(([type, size]) => ({
    text: `${type} · ${size}`,
    source: src[factKey.size(type)],
  }))
  const phoneProven = profile.identities.some((i) => i.channel === 'whatsapp' && samePhone(i.externalId, profile.phone))
  const emailProven = profile.identities.some(
    (i) => i.channel === 'email' && i.externalId.trim().toLowerCase() === profile.email?.trim().toLowerCase(),
  )
  // Proved with a one-time code in a chat.
  const phoneByCode = profile.codeVerified.some((t) => samePhone(t, profile.phone))
  const emailByCode = profile.codeVerified.includes(profile.email?.trim().toLowerCase() ?? '')
  const channels = [...new Set(profile.identities.map((i) => channelMeta[i.channel].label))]
  const edit = (
    <Button size="icon-sm" variant="ghost" aria-label="Edit customer" onClick={onEdit}>
      <Pencil />
    </Button>
  )

  return (
    <div className="flex flex-col gap-4 p-4">
      {withHeader && (
        <div className="flex items-center gap-3">
          <ContactAvatar name={name} size="lg" />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="flex items-center gap-2 truncate text-sm font-semibold">
              <Link
                to="/customers"
                search={{ segment: 'all', customer: profile.id }}
                className="truncate hover:underline"
              >
                {name}
              </Link>
              {profile.blocked && <Badge variant="destructive">Blocked</Badge>}
            </span>
            <span className="truncate text-xs text-muted-foreground">{channels.join(', ')}</span>
            <StageBadges contactId={profile.id} />
          </div>
          {edit}
        </div>
      )}

      <BuyingSummary contactId={profile.id} />
      <Balance contactId={profile.id} conversationId={conversationId} />

      {!withHeader && (
        <div className="-mb-3 flex items-center justify-between">
          <h3 className="text-[13px] font-semibold">Details</h3>
          <div className="-me-1.5">{edit}</div>
        </div>
      )}
      <dl className="flex flex-col">
        {withHeader && (
          <Row
            label="Phone"
            value={profile.phone}
            hint={
              phoneProven ? (
                <Proven by="WhatsApp" />
              ) : phoneByCode ? (
                <Proven by="Code" />
              ) : (
                <Source source={src.phone} />
              )
            }
          />
        )}
        {withHeader && (
          <Row
            label="Email"
            value={profile.email}
            hint={
              emailProven ? <Proven by="Email" /> : emailByCode ? <Proven by="Code" /> : <Source source={src.email} />
            }
          />
        )}
        <Row label="Address" value={a.address} hint={<Source source={src.address} />} />
        <Row label="City" value={a.city} hint={<Source source={src.city} />} />
        <Row label="Language" value={a.language} hint={<Source source={src.language} />} />
        {profile.fields.map((f) => (
          <Row
            key={f.id}
            label={f.name}
            value={f.value}
            locked={f.private}
            hint={<Source source={src[factKey.field(f.id)]} />}
          />
        ))}
      </dl>

      <Chips label="Sizes" values={sizes} />
      <Chips
        label="Preferences"
        values={(a.preferences ?? []).map((p) => ({ text: p, source: src[factKey.preference(p)] }))}
      />

      {(a.notes?.length ?? 0) > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">Notes</span>
          <ul className="flex list-disc flex-col gap-1 ps-4 text-[13px]">
            {a.notes?.map((n) => (
              <li key={n}>
                {n} <Source source={src[factKey.note(n)]} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="flex items-center gap-1.5 text-xs text-faint-foreground">
        <Brain className="size-3 shrink-0" />
        The AI keeps this up to date
      </p>
      <BlockButton profile={profile} />
    </div>
  )
}

/**
 * What the customer owes across their orders (a khata): the amount, how late, the ways to act (remind, record money
 * they paid, share their statement) and the ledger behind it. Hidden when they owe nothing. Remind drafts the
 * reminder into the chat's composer when the chat is open; elsewhere the AI sends it in their chat.
 */
function Balance({ contactId, conversationId }: { contactId: string; conversationId?: string }) {
  const queryClient = useQueryClient()
  const { data } = useQuery(customerBalanceQuery(contactId))
  const canRecord = useAbility().can('update', 'Order')
  const putDraft = useComposerDraft((s) => s.put)
  const [amount, setAmount] = useState('')
  const [recording, setRecording] = useState(false)
  const receive = useMutation({
    mutationFn: () => receiveFromCustomer(contactId, Number(amount)),
    onSuccess: (after) => {
      setAmount('')
      setRecording(false)
      queryClient.setQueryData(customerBalanceQuery(contactId).queryKey, after)
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      void queryClient.invalidateQueries({ queryKey: ['money'] })
      // OkCredit's receipt: in the chat, offer to tell the customer, drafted by the AI for the team to send.
      toast.success(`Recorded on order${after.settled.length > 1 ? 's' : ''} #${after.settled.join(', #')}`, {
        action: conversationId ? { label: 'Tell them', onClick: () => receipt.mutate() } : undefined,
      })
    },
    onError: (err) => toast.error(err.message),
  })
  const remind = useMutation({
    mutationFn: async () =>
      conversationId
        ? { kind: 'draft' as const, text: (await suggestReplyFor(conversationId, 'remind')).text }
        : { kind: 'sent' as const, sent: await remindCustomers([contactId]) },
    onSuccess: (r) => {
      if (r.kind === 'draft') {
        if (r.text && conversationId) putDraft(conversationId, r.text)
        else toast('Nothing to draft')
      } else {
        if (r.sent.reminded.length) toast.success('The AI will remind them in their chat')
        for (const s of r.sent.skipped) toast(s.why)
        void queryClient.invalidateQueries({ queryKey: ['money', 'customers-owe'] })
      }
    },
    onError: (err) => toast.error(err.message),
  })
  const receipt = useMutation({
    mutationFn: () => suggestReplyFor(conversationId ?? '', 'receipt'),
    onSuccess: (r) => {
      if (r.text && conversationId) putDraft(conversationId, r.text)
    },
    onError: (err) => toast.error(err.message),
  })
  const statement = useMutation({
    mutationFn: () => statementLink(contactId),
    onSuccess: async ({ url }) => {
      await navigator.clipboard.writeText(url).catch(() => undefined)
      toast.success('Statement link copied', { action: { label: 'Open', onClick: () => window.open(url, '_blank') } })
    },
    onError: (err) => toast.error(err.message),
  })
  if (!data || data.owed <= 0 || !data.currency) return null
  const money = (n: number) => formatMoney(n, data.currency ?? 'USD')
  const days = data.orders.flatMap((o) => (o.payBy ? [o.payBy] : [])).sort()
  const promised = data.history.find((h) => h.kind === 'pay_by')
  return (
    <section aria-label="Owes" className="flex flex-col gap-2.5 rounded-lg border px-3 py-2.5 text-[13px]">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-lg font-semibold tabular-nums">{money(data.owed)}</span>
        {data.overdue > 0 ? (
          <span className="rounded-full bg-warning/12 px-1.75 py-px text-[11.5px] font-medium text-warning-foreground">
            {money(data.overdue)} late
          </span>
        ) : days[0] ? (
          <span className="rounded-full bg-muted px-1.75 py-px text-[11.5px] font-medium text-muted-foreground">
            Pay by {format(new Date(`${days[0]}T00:00`), 'd MMM')}
          </span>
        ) : null}
      </div>
      <span className="-mt-2 text-xs text-muted-foreground">
        Owes on {data.orders.map((o) => `#${o.number}`).join(', ')}
        {promised?.by === 'ai' && promised.detail
          ? ` · promised ${format(new Date(`${promised.detail}T00:00`), 'EEE d MMM')}`
          : ''}
      </span>
      {canRecord && (
        <div className="flex gap-1.5">
          <Button size="sm" variant="outline" disabled={remind.isPending} onClick={() => remind.mutate()}>
            {remind.isPending ? <Spinner /> : <Bell data-icon="inline-start" />}
            Remind
          </Button>
          <Button size="sm" variant="outline" onClick={() => setRecording(!recording)}>
            <HandCoins data-icon="inline-start" />
            Record payment
          </Button>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Statement"
                className="ms-auto text-muted-foreground"
                disabled={statement.isPending}
                onClick={() => statement.mutate()}
              >
                <Link2 />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Copy the link to what they owe</TooltipContent>
          </Tooltip>
        </div>
      )}
      {canRecord && recording && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (Number(amount) > 0) receive.mutate()
          }}
        >
          <Input
            aria-label="Amount received"
            inputMode="decimal"
            placeholder="Amount received"
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
            className="h-8"
          />
          <Button type="submit" size="sm" disabled={!(Number(amount) > 0) || receive.isPending}>
            Record
          </Button>
        </form>
      )}
      {data.history.length > 0 && (
        <ol aria-label="Ledger" className="-mb-1 flex flex-col border-t pt-1">
          {data.history.slice(0, 6).map((h) => (
            <LedgerRow key={`${h.kind}-${h.at}-${h.orderNumber}`} item={h} money={money} />
          ))}
        </ol>
      )}
    </section>
  )
}

const LEDGER_ICONS = { order: ShoppingBag, paid: HandCoins, pay_by: CalendarClock, reminder: Bell } as const

/** One line of the khata: an order owed on (+), money paid (−), a day to pay by, a reminder the AI sent. */
function LedgerRow({ item: h, money }: { item: LedgerItem; money: (n: number) => string }) {
  const Icon = LEDGER_ICONS[h.kind]
  const when = format(new Date(h.at), 'd MMM')
  const title =
    h.kind === 'order'
      ? `#${h.orderNumber}`
      : h.kind === 'paid'
        ? 'Paid'
        : h.kind === 'pay_by'
          ? h.detail
            ? `${h.by === 'ai' ? 'Promised' : 'Pay by'} ${format(new Date(`${h.detail}T00:00`), 'EEE d MMM')}`
            : 'Pay-by day removed'
          : 'Reminder sent'
  return (
    <li className="flex items-start gap-2.5 py-1.5">
      <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{title}</span>
        <span className="text-xs text-muted-foreground">
          {h.kind === 'order' ? when : `${h.orderNumber ? `#${h.orderNumber} · ` : ''}${when}`}
        </span>
      </span>
      {h.amount !== null && (
        <span className={cn('tabular-nums', h.kind === 'paid' && 'text-success-foreground')}>
          {h.kind === 'paid' ? '− ' : '+ '}
          {money(h.amount)}
        </span>
      )}
    </li>
  )
}

/** Spam or a scammer: their chats close, and new messages wake neither the AI nor the team. Undo in the toast. */
function BlockButton({ profile }: { profile: CustomerProfile }) {
  const queryClient = useQueryClient()
  const block = useMutation({
    mutationFn: (blocked: boolean) => blockContact(profile.id, blocked),
    onSuccess: (updated, blocked) => {
      queryClient.setQueryData(contactQuery(profile.id).queryKey, updated)
      void queryClient.invalidateQueries({ queryKey: ['conversation-list'] })
      void queryClient.invalidateQueries({ queryKey: ['conversation-counts'] })
      if (blocked)
        toast.success('Blocked. The AI won’t answer them.', {
          action: { label: 'Undo', onClick: () => block.mutate(false) },
        })
      else toast.success('Unblocked')
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <Button
      size="sm"
      variant="ghost"
      className="self-start text-muted-foreground"
      disabled={block.isPending}
      onClick={() => block.mutate(!profile.blocked)}
    >
      <Ban data-icon="inline-start" />
      {profile.blocked ? 'Unblock' : 'Block'}
    </Button>
  )
}

const toLines = (values?: string[]) => (values ?? []).join('\n')
const fromLines = (text: string) =>
  text
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean)

const sizesToText = (sizes?: Record<string, string>) =>
  Object.entries(sizes ?? {})
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ')

function textToSizes(text: string) {
  const sizes: Record<string, string> = {}
  for (const part of text.split(',')) {
    const [type, size] = part.split(':').map((v) => v.trim())
    if (type && size) sizes[type] = size
  }
  return sizes
}

// The server's rules for the plain fields; sizes and lists are typed as text and split on save.
const profileForm = z.object({
  name: updateContactBody.shape.name.unwrap().unwrap(),
  phone: updateContactBody.shape.phone.unwrap().unwrap(),
  email: updateContactBody.shape.email.unwrap().unwrap().or(z.literal('')),
  address: updateContactBody.shape.address.unwrap(),
  city: updateContactBody.shape.city.unwrap(),
  language: updateContactBody.shape.language.unwrap(),
  sizes: z.string(),
  preferences: z.string(),
  notes: z.string(),
  fields: z.record(z.string(), z.string().max(200)),
})

/** Radix selects can't hold an empty value, so "not known" has its own. */
const UNKNOWN = '__unknown'

function ProfileForm({ profile, onDone }: { profile: CustomerProfile; onDone: () => void }) {
  const queryClient = useQueryClient()
  const a = profile.attributes
  const save = useMutation({
    mutationFn: (body: UpdateContactBody) => updateContact(profile.id, body),
    onSuccess: (updated) => {
      queryClient.setQueryData(['contacts', profile.id], updated)
      void queryClient.invalidateQueries({ queryKey: ['conversation-list'] })
      toast.success('Customer saved')
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      name: profile.name ?? '',
      phone: profile.phone ?? '',
      email: profile.email ?? '',
      address: a.address ?? '',
      city: a.city ?? '',
      language: a.language ?? '',
      sizes: sizesToText(a.sizes),
      preferences: toLines(a.preferences),
      notes: toLines(a.notes),
      fields: Object.fromEntries(profile.fields.map((f) => [f.id, f.value ?? ''])),
    },
    validators: { onChange: profileForm },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        name: value.name || null,
        phone: value.phone || null,
        email: value.email || null,
        address: value.address,
        city: value.city,
        language: value.language,
        sizes: textToSizes(value.sizes),
        preferences: fromLines(value.preferences),
        notes: fromLines(value.notes),
        fields: Object.fromEntries(Object.entries(value.fields).map(([id, v]) => [id, v === UNKNOWN ? '' : v])),
      }),
  })

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-4 p-4">
        <FieldGroup>
          <form.AppField name="name">{(field) => <field.TextField label="Name" />}</form.AppField>
          <form.AppField name="phone">{(field) => <field.TextField label="Phone" />}</form.AppField>
          <form.AppField name="email">{(field) => <field.TextField label="Email" type="email" />}</form.AppField>
          <form.AppField name="address">{(field) => <field.TextareaField label="Address" rows={2} />}</form.AppField>
          <form.AppField name="city">{(field) => <field.TextField label="City" />}</form.AppField>
          <form.AppField name="language">{(field) => <field.TextField label="Language" />}</form.AppField>
          <form.AppField name="sizes">
            {(field) => <field.TextField label="Sizes" placeholder="shirt: XL, shoes: 42" />}
          </form.AppField>
          <form.AppField name="preferences">
            {(field) => <field.TextareaField label="Preferences" rows={2} description="One per line." />}
          </form.AppField>
          <form.AppField name="notes">
            {(field) => <field.TextareaField label="Notes" rows={3} description="One per line." />}
          </form.AppField>
          {profile.fields.map((f) => (
            <form.AppField key={f.id} name={`fields.${f.id}`}>
              {(field) =>
                f.options.length > 0 ? (
                  <field.SelectField
                    label={f.name}
                    placeholder="Not known"
                    options={[
                      { value: UNKNOWN, label: 'Not known' },
                      ...f.options.map((o) => ({ value: o, label: o })),
                    ]}
                  />
                ) : (
                  <field.TextField label={f.name} />
                )
              }
            </form.AppField>
          ))}
        </FieldGroup>
        <form.FormError error={save.error} />
        <div className="flex gap-2">
          <form.SubmitButton>Save</form.SubmitButton>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </form.AppForm>
  )
}
