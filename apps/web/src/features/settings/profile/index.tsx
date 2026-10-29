import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { FieldGroup } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { useCurrentUser } from '@/hooks/use-current-user'
import { authClient, fetchAuthConfig } from '@/lib/auth-client'
import { ContentSection } from '../components/content-section'

const nameForm = z.object({ name: z.string().trim().min(1, 'Enter your name').max(80) })

const emailForm = z.object({ email: z.email('Enter an email address') })

const passwordForm = z
  .object({
    current: z.string().min(1, 'Enter your current password'),
    next: z.string().min(10, 'At least 10 characters'),
    again: z.string(),
  })
  .refine((v) => v.next === v.again, { message: 'The passwords don’t match', path: ['again'] })

/** Your own account: name, email and password. */
export function SettingsProfile() {
  const user = useCurrentUser()
  return (
    <ContentSection title="Profile" desc="How your teammates see you, and your sign-in.">
      {user ? (
        <div className="flex max-w-md flex-col gap-8">
          <NameForm name={user.name} email={user.email} role={user.role} />
          <EmailForm email={user.email} />
          <PasswordForm />
        </div>
      ) : (
        <Skeleton className="h-60 max-w-md rounded-xl" />
      )}
    </ContentSection>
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
    },
  })
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-4">
        <FieldGroup>
          <form.AppField name="name">
            {(field) => <field.TextField label="Name" autoComplete="name" maxLength={80} />}
          </form.AppField>
        </FieldGroup>
        <p className="text-muted-foreground">
          {email} · <span className="capitalize">{role}</span>
        </p>
        <form.FormError error={error} />
        <form.SubmitButton className="self-start">Save</form.SubmitButton>
      </form>
    </form.AppForm>
  )
}

/**
 * A new sign-in email: the current address approves the change, then the new one is confirmed. Needs the
 * install's email; without it the field isn't offered.
 */
function EmailForm({ email }: { email: string }) {
  const { data: config } = useQuery({ queryKey: ['auth-config'], queryFn: fetchAuthConfig })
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
        callbackURL: `${window.location.origin}/settings/profile`,
      })
      if (failed) return setError(new Error(failed.message ?? 'Could not change the email'))
      form.reset()
      toast.success(`Check ${email} to approve the change`)
    },
  })
  if (!config?.email) return null
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-4 border-t pt-6">
        <h3 className="font-semibold text-foreground">Email</h3>
        <FieldGroup>
          <form.AppField name="email">
            {(field) => (
              <field.TextField
                label="New email"
                type="email"
                autoComplete="email"
                description={`We’ll email ${email} to approve it first.`}
              />
            )}
          </form.AppField>
        </FieldGroup>
        <form.FormError error={error} />
        <form.SubmitButton className="self-start">Change email</form.SubmitButton>
      </form>
    </form.AppForm>
  )
}

function PasswordForm() {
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
      form.reset()
      toast.success('Password changed. Other devices were signed out.')
    },
  })
  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-4 border-t pt-6">
        <h3 className="font-semibold text-foreground">Password</h3>
        <FieldGroup>
          <form.AppField name="current">
            {(field) => <field.PasswordField label="Current password" autoComplete="current-password" />}
          </form.AppField>
          <form.AppField name="next">
            {(field) => <field.PasswordField label="New password" autoComplete="new-password" />}
          </form.AppField>
          <form.AppField name="again">
            {(field) => <field.PasswordField label="New password again" autoComplete="new-password" />}
          </form.AppField>
        </FieldGroup>
        <form.FormError error={error} />
        <form.SubmitButton className="self-start">Change password</form.SubmitButton>
      </form>
    </form.AppForm>
  )
}
