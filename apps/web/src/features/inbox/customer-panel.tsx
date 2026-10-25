import type { CustomerProfile, UpdateContactBody } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Brain, Pencil } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { contactQuery, updateContact } from '@/lib/api'
import { ContactAvatar, channelMeta } from './channel'

/** Customer memory: what the AI and the team know about this person. */
export function CustomerPanel({ contactId }: { contactId: string }) {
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
    <ProfileView profile={profile} onEdit={() => setEditing(true)} />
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

function ProfileView({ profile, onEdit }: { profile: CustomerProfile; onEdit: () => void }) {
  const a = profile.attributes
  const name = profile.name ?? profile.phone ?? 'Unknown'
  const sizes = Object.entries(a.sizes ?? {}).map(([type, size]) => `${type} · ${size}`)
  const channels = [...new Set(profile.identities.map((i) => channelMeta[i.channel].label))]

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-center gap-3">
        <ContactAvatar name={name} size="lg" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold">{name}</span>
          <span className="truncate text-xs text-muted-foreground">{channels.join(', ')}</span>
        </div>
        <Button size="icon-sm" variant="ghost" aria-label="Edit customer" onClick={onEdit}>
          <Pencil />
        </Button>
      </div>

      <dl className="flex flex-col">
        <Row label="Phone" value={profile.phone} />
        <Row label="Email" value={profile.email} />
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
        The AI reads this before every reply and saves new details itself.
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

function ProfileForm({ profile, onDone }: { profile: CustomerProfile; onDone: () => void }) {
  const queryClient = useQueryClient()
  const a = profile.attributes
  const [form, setForm] = useState({
    name: profile.name ?? '',
    phone: profile.phone ?? '',
    email: profile.email ?? '',
    address: a.address ?? '',
    city: a.city ?? '',
    language: a.language ?? '',
    sizes: sizesToText(a.sizes),
    preferences: toLines(a.preferences),
    notes: toLines(a.notes),
  })
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  const save = useMutation({
    mutationFn: (body: UpdateContactBody) => updateContact(profile.id, body),
    onSuccess: (updated) => {
      queryClient.setQueryData(['contacts', profile.id], updated)
      void queryClient.invalidateQueries({ queryKey: ['conversations'], exact: true })
      toast.success('Customer saved')
      onDone()
    },
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    save.mutate({
      name: form.name || null,
      phone: form.phone || null,
      email: form.email || null,
      address: form.address,
      city: form.city,
      language: form.language,
      sizes: textToSizes(form.sizes),
      preferences: fromLines(form.preferences),
      notes: fromLines(form.notes),
    })
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4 p-4">
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="c-name">Name</FieldLabel>
          <Input id="c-name" value={form.name} onChange={set('name')} />
        </Field>
        <Field>
          <FieldLabel htmlFor="c-phone">Phone</FieldLabel>
          <Input id="c-phone" value={form.phone} onChange={set('phone')} />
        </Field>
        <Field>
          <FieldLabel htmlFor="c-email">Email</FieldLabel>
          <Input id="c-email" type="email" value={form.email} onChange={set('email')} />
        </Field>
        <Field>
          <FieldLabel htmlFor="c-address">Address</FieldLabel>
          <Textarea id="c-address" rows={2} value={form.address} onChange={set('address')} />
        </Field>
        <Field>
          <FieldLabel htmlFor="c-city">City</FieldLabel>
          <Input id="c-city" value={form.city} onChange={set('city')} />
        </Field>
        <Field>
          <FieldLabel htmlFor="c-language">Language</FieldLabel>
          <Input id="c-language" value={form.language} onChange={set('language')} />
        </Field>
        <Field>
          <FieldLabel htmlFor="c-sizes">Sizes</FieldLabel>
          <Input id="c-sizes" placeholder="kurta: XL, shoes: 42" value={form.sizes} onChange={set('sizes')} />
        </Field>
        <Field>
          <FieldLabel htmlFor="c-prefs">Preferences</FieldLabel>
          <Textarea id="c-prefs" rows={2} value={form.preferences} onChange={set('preferences')} />
          <FieldDescription>One per line.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="c-notes">Notes</FieldLabel>
          <Textarea id="c-notes" rows={3} value={form.notes} onChange={set('notes')} />
          <FieldDescription>One per line.</FieldDescription>
        </Field>
      </FieldGroup>
      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && <Spinner data-icon="inline-start" />}
          Save
        </Button>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
