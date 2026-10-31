import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { Camera } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useCurrentUser } from '@/hooks/use-current-user'
import { uploadImage } from '@/lib/api'
import { authClient, fetchAuthConfig } from '@/lib/auth-client'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'
import { Devices } from './devices'

const route = getRouteApi('/_authenticated/settings/profile')

const nameForm = z.object({ name: z.string().trim().min(1, 'Enter your name').max(80) })
const emailForm = z.object({ email: z.email('Enter an email address') })
const passwordForm = z
  .object({
    current: z.string().min(1, 'Enter your current password'),
    next: z.string().min(10, 'At least 10 characters'),
    again: z.string(),
  })
  .refine((v) => v.next === v.again, { message: 'The passwords don’t match', path: ['again'] })

const TABS = [
  { key: 'profile', label: 'Profile' },
  { key: 'security', label: 'Security' },
] as const

/** Your own account: how teammates see you, and how you sign in. */
export function SettingsProfile() {
  const user = useCurrentUser()
  const { tab = 'profile' } = route.useSearch()
  const navigate = useNavigate()
  return (
    <ContentSection title="Profile" desc="How your teammates see you, and how you sign in.">
      <div className="flex max-w-xl flex-col gap-6">
        <div role="tablist" aria-label="Profile" className="flex gap-5 border-b">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() =>
                void navigate({ to: '/settings/profile', search: t.key === 'profile' ? {} : { tab: t.key } })
              }
              className={cn(
                'py-2 text-muted-foreground hover:text-foreground',
                tab === t.key && 'font-semibold text-foreground shadow-[inset_0_-2px_0_var(--primary)]',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        {!user ? (
          <Skeleton className="h-60 rounded-xl" />
        ) : tab === 'profile' ? (
          <div className="flex flex-col gap-6">
            <Photo name={user.name} image={user.avatar} initials={user.initials} />
            <NameForm name={user.name} email={user.email} role={user.role} />
          </div>
        ) : (
          <div className="flex flex-col gap-8">
            <SignIn email={user.email} />
            <Devices />
          </div>
        )}
      </div>
    </ContentSection>
  )
}

/** Your photo: shown to teammates beside your replies and notes. */
function Photo({ name, image, initials }: { name: string; image: string; initials: string }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const save = async (next: string) => {
    setBusy(true)
    const { error } = await authClient.updateUser({ image: next })
    setBusy(false)
    if (error) toast.error(error.message ?? 'Could not save the photo')
    else toast.success(next ? 'Photo saved' : 'Photo removed')
  }
  const pick = async (file?: File) => {
    if (!file) return
    if (!file.type.startsWith('image/')) return toast.error('Choose a photo (JPG, PNG or WebP)')
    try {
      setBusy(true)
      const { path } = await uploadImage(file)
      await save(path)
    } catch (err) {
      setBusy(false)
      toast.error(err instanceof Error ? err.message : 'Could not upload the photo')
    }
  }
  return (
    <div className="flex items-center gap-4">
      <button
        type="button"
        onClick={() => input.current?.click()}
        aria-label="Change photo"
        className="group relative size-16 shrink-0 overflow-hidden rounded-full"
      >
        <Avatar className="size-16">
          {image && <AvatarImage src={image} alt={name} className="object-cover" />}
          <AvatarFallback className="text-lg font-semibold">{initials}</AvatarFallback>
        </Avatar>
        <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100">
          {busy ? <Spinner className="size-4" /> : <Camera className="size-4" />}
        </span>
      </button>
      <div className="flex flex-col gap-1.5">
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
            {image ? 'Change photo' : 'Upload photo'}
          </Button>
          {image && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save('')}>
              Remove
            </Button>
          )}
        </div>
        <span className="text-xs text-muted-foreground">Square photos look best.</span>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          void pick(e.target.files?.[0])
          e.target.value = ''
        }}
      />
    </div>
  )
}

function NameForm({ name, email, role }: { name: string; email: string; role: string }) {
  const [error, setError] = useState<Error | null>(null)
  const form = useAppForm({
    defaultValues: { name },
    validators: { onChange: nameForm },
    onSubmit: async ({ value }) => {
      setError(null)
      const { error: failed } = await authClient.updateUser({ name: value.name.trim() })
      if (failed) return setError(new Error(failed.message ?? 'Could not save'))
      toast.success('Name saved')
      form.reset({ name: value.name.trim() })
    },
  })
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-4">
        <FieldGroup>
          <form.AppField name="name">
            {(field) => (
              <field.TextField
                label="Name"
                autoComplete="name"
                maxLength={80}
                description={`${email} · ${role.charAt(0).toUpperCase()}${role.slice(1)}`}
              />
            )}
          </form.AppField>
        </FieldGroup>
        <form.FormError error={error} />
        <form.Subscribe selector={(s) => s.isDirty}>
          {(dirty) => (
            <form.SubmitButton className="self-start" disabled={!dirty}>
              Save
            </form.SubmitButton>
          )}
        </form.Subscribe>
      </form>
    </form.AppForm>
  )
}

/** Email and password as rows; Change opens the form in place. */
function SignIn({ email }: { email: string }) {
  const { data: config } = useQuery({ queryKey: ['auth-config'], queryFn: fetchAuthConfig })
  const [open, setOpen] = useState<'email' | 'password' | null>(null)
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-[13px] font-semibold text-foreground">Sign-in</h3>
      <SettingsBox className="divide-y">
        <div className="flex flex-col gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="w-24 shrink-0 text-muted-foreground">Email</span>
            <span className="min-w-0 flex-1 truncate text-foreground">{email}</span>
            {config?.email && open !== 'email' && (
              <Button size="sm" variant="outline" onClick={() => setOpen('email')}>
                Change
              </Button>
            )}
          </div>
          {open === 'email' && <EmailForm email={email} onDone={() => setOpen(null)} />}
        </div>
        <div className="flex flex-col gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="w-24 shrink-0 text-muted-foreground">Password</span>
            <span className="min-w-0 flex-1 text-foreground">••••••••••</span>
            {open !== 'password' && (
              <Button size="sm" variant="outline" onClick={() => setOpen('password')}>
                Change
              </Button>
            )}
          </div>
          {open === 'password' && <PasswordForm onDone={() => setOpen(null)} />}
        </div>
      </SettingsBox>
    </section>
  )
}

/** A new sign-in email: the current address approves the change, then the new one is confirmed. */
function EmailForm({ email, onDone }: { email: string; onDone: () => void }) {
  const [error, setError] = useState<Error | null>(null)
  const form = useAppForm({
    defaultValues: { email: '' },
    validators: { onChange: emailForm },
    onSubmit: async ({ value }) => {
      setError(null)
      const next = value.email.trim()
      if (next.toLowerCase() === email.toLowerCase()) return setError(new Error('That’s already your email'))
      const { error: failed } = await authClient.changeEmail({
        newEmail: next,
        callbackURL: `${window.location.origin}/settings/profile?tab=security`,
      })
      if (failed) return setError(new Error(failed.message ?? 'Could not change the email'))
      toast.success(`Check ${email} to approve the change`)
      onDone()
    },
  })
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-3">
        <FieldGroup>
          <form.AppField name="email">
            {(field) => (
              <field.TextField
                label="New email"
                type="email"
                autoComplete="email"
                autoFocus
                description={`We’ll email ${email} to approve it first.`}
              />
            )}
          </form.AppField>
        </FieldGroup>
        <form.FormError error={error} />
        <div className="flex gap-2">
          <form.SubmitButton>Send approval</form.SubmitButton>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </form.AppForm>
  )
}

function PasswordForm({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState<Error | null>(null)
  const form = useAppForm({
    defaultValues: { current: '', next: '', again: '' },
    validators: { onChange: passwordForm },
    onSubmit: async ({ value }) => {
      setError(null)
      const { error: failed } = await authClient.changePassword({
        currentPassword: value.current,
        newPassword: value.next,
        revokeOtherSessions: true,
      })
      if (failed) return setError(new Error(failed.message ?? 'Could not change the password'))
      toast.success('Password changed. Other devices were signed out.')
      onDone()
    },
  })
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-3">
        <FieldGroup>
          <form.AppField name="current">
            {(field) => <field.PasswordField label="Current password" autoComplete="current-password" autoFocus />}
          </form.AppField>
          <form.AppField name="next">
            {(field) => <field.PasswordField label="New password" autoComplete="new-password" />}
          </form.AppField>
          <form.AppField name="again">
            {(field) => <field.PasswordField label="New password again" autoComplete="new-password" />}
          </form.AppField>
        </FieldGroup>
        <form.FormError error={error} />
        <div className="flex gap-2">
          <form.SubmitButton>Change password</form.SubmitButton>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </form.AppForm>
  )
}
