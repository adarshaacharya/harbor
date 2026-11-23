import { type CustomerProfile, formatMoney, type UpdateContactBody, updateContactBody } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Brain, Lock, Pencil } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { blockContact, contactQuery, customerBalanceQuery, receiveFromCustomer, updateContact } from '@/lib/api'
import { BuyingSummary, StageBadges } from '../customers/insights-card'
import { ContactAvatar, channelMeta } from './channel'

/**
 * Customer memory: what the AI and the team know about this person. `withHeader` false leaves out the name,
 * phone and email for places that already show them (the customer sheet).
 */
export function CustomerPanel({ contactId, withHeader = true }: { contactId: string; withHeader?: boolean }) {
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
    <ProfileView profile={profile} withHeader={withHeader} onEdit={() => setEditing(true)} />
  )
}

function Row({ label, value, locked }: { label: string; value?: string | null; locked?: boolean }) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] items-baseline gap-2 py-1">
      <dt className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
        <span className="truncate">{label}</span>
        {locked && <Lock aria-label="Private" className="size-3 shrink-0" />}
      </dt>
      <dd className="min-w-0 text-[13px] break-words">{value || <span className="text-faint-foreground">—</span>}</dd>
    </div>
  )
}

function Chips({
  label,
  values,
  variant = 'secondary',
}: {
  label: string
  values: string[]
  variant?: 'secondary' | 'outline'
}) {
  if (values.length === 0) return null
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="flex flex-wrap gap-1">
        {values.map((v) => (
          <Badge key={v} variant={variant} className="font-normal">
            {v}
          </Badge>
        ))}
      </div>
    </div>
  )
}

function ProfileView({
  profile,
  withHeader,
  onEdit,
}: {
  profile: CustomerProfile
  withHeader: boolean
  onEdit: () => void
}) {
  const a = profile.attributes
  const name = profile.name ?? profile.phone ?? 'Unknown'
  const sizes = Object.entries(a.sizes ?? {}).map(([type, size]) => `${type} · ${size}`)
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
              {name}
              {profile.blocked && <Badge variant="destructive">Blocked</Badge>}
            </span>
            <span className="truncate text-xs text-muted-foreground">{channels.join(', ')}</span>
            <StageBadges contactId={profile.id} />
          </div>
          {edit}
        </div>
      )}

      <BuyingSummary contactId={profile.id} />
      <Balance contactId={profile.id} />

      {!withHeader && (
        <div className="-mb-3 flex items-center justify-between">
          <h3 className="text-[13px] font-semibold">Details</h3>
          <div className="-me-1.5">{edit}</div>
        </div>
      )}
      <dl className="flex flex-col">
        {withHeader && <Row label="Phone" value={profile.phone} />}
        {withHeader && <Row label="Email" value={profile.email} />}
        <Row label="Address" value={a.address} />
        <Row label="City" value={a.city} />
        <Row label="Language" value={a.language} />
        {profile.fields.map((f) => (
          <Row key={f.id} label={f.name} value={f.value} locked={f.private} />
        ))}
      </dl>

      <Chips label="Sizes" values={sizes} />
      <Chips label="Preferences" values={a.preferences ?? []} variant="outline" />

      {(a.notes?.length ?? 0) > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">Notes</span>
          <ul className="flex list-disc flex-col gap-1 ps-4 text-[13px]">
            {a.notes?.map((n) => (
              <li key={n}>{n}</li>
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
 * What the customer owes across their orders (a khata), and recording money they paid toward it, which settles
 * their oldest orders first. Hidden when they owe nothing.
 */
function Balance({ contactId }: { contactId: string }) {
  const queryClient = useQueryClient()
  const { data } = useQuery(customerBalanceQuery(contactId))
  const canRecord = useAbility().can('update', 'Order')
  const [amount, setAmount] = useState('')
  const receive = useMutation({
    mutationFn: () => receiveFromCustomer(contactId, Number(amount)),
    onSuccess: (after) => {
      setAmount('')
      queryClient.setQueryData(customerBalanceQuery(contactId).queryKey, after)
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      toast.success(`Recorded on order${after.settled.length > 1 ? 's' : ''} #${after.settled.join(', #')}`)
    },
    onError: (err) => toast.error(err.message),
  })
  if (!data || data.owed <= 0 || !data.currency) return null
  const money = (n: number) => formatMoney(n, data.currency ?? 'USD')
  return (
    <section aria-label="Owes" className="flex flex-col gap-2 rounded-lg border px-3 py-2.5 text-[13px]">
      <div className="flex items-baseline gap-2">
        <span className="font-medium text-foreground">Owes {money(data.owed)}</span>
        <span className="text-xs text-muted-foreground">{data.orders.map((o) => `#${o.number}`).join(', ')}</span>
      </div>
      {data.overdue > 0 && (
        <span className="text-xs text-warning-foreground">{money(data.overdue)} past the day they said they’d pay</span>
      )}
      {canRecord && (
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
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
            className="h-8"
          />
          <Button type="submit" size="sm" variant="outline" disabled={!(Number(amount) > 0) || receive.isPending}>
            Record
          </Button>
        </form>
      )}
    </section>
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
