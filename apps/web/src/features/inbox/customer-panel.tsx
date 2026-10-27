import { type CustomerProfile, type UpdateContactBody, updateContactBody } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Brain, Pencil } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { contactQuery, updateContact } from '@/lib/api'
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

function Row({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] items-baseline gap-2 py-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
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
            <span className="truncate text-sm font-semibold">{name}</span>
            <span className="truncate text-xs text-muted-foreground">{channels.join(', ')}</span>
            <StageBadges contactId={profile.id} />
          </div>
          {edit}
        </div>
      )}

      <BuyingSummary contactId={profile.id} />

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

      <p className="flex items-start gap-1.5 rounded-md bg-ai-soft px-2.5 py-2 text-xs text-muted-foreground">
        <Brain className="mt-px size-3.5 shrink-0 text-ai" />
        The AI reads this before every reply and keeps it up to date after each chat. Its changes show in the chat.
      </p>
    </div>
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
})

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
            {(field) => <field.TextField label="Sizes" placeholder="kurta: XL, shoes: 42" />}
          </form.AppField>
          <form.AppField name="preferences">
            {(field) => <field.TextareaField label="Preferences" rows={2} description="One per line." />}
          </form.AppField>
          <form.AppField name="notes">
            {(field) => <field.TextareaField label="Notes" rows={3} description="One per line." />}
          </form.AppField>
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
