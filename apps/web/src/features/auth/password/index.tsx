import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { MailCheck } from 'lucide-react'
import { useState } from 'react'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { FieldGroup } from '@/components/ui/field'
import { authClient } from '@/lib/auth-client'
import { AuthShell } from '../auth-shell'

const back = (
  <Link
    to="/sign-in"
    className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
  >
    Back to sign in
  </Link>
)

/** Asks for a password link by email. Says the same thing whether or not the address has an account. */
export function ForgotPassword() {
  const [sentTo, setSentTo] = useState<string>()
  const [error, setError] = useState<Error | null>(null)
  const form = useAppForm({
    defaultValues: { email: '' },
    validators: { onChange: z.object({ email: z.email('Enter your email address') }) },
    onSubmit: async ({ value }) => {
      setError(null)
      const email = value.email.trim()
      const { error: failed } = await authClient.requestPasswordReset({
        email,
        redirectTo: `${window.location.origin}/reset-password`,
      })
      if (failed) setError(new Error(failed.message ?? 'Could not send the link. Try again.'))
      else setSentTo(email)
    },
  })

  if (sentTo) {
    return (
      <AuthShell>
        <MailCheck className="size-6 text-primary" />
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">Check your email</h1>
          <p className="text-sm text-muted-foreground">
            If {sentTo} has an account, a link to choose a new password is on its way.
          </p>
        </div>
        {back}
      </AuthShell>
    )
  }

  return (
    <AuthShell>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">Forgot your password?</h1>
        <p className="text-sm text-muted-foreground">We’ll email you a link to choose a new one.</p>
      </div>
      <form.AppForm>
        <form.FormError error={error} />
        <form onSubmit={submitWith(form)} noValidate>
          <FieldGroup>
            <form.AppField name="email">
              {(field) => <field.TextField label="Email" type="email" autoComplete="email" />}
            </form.AppField>
            <form.SubmitButton>Send link</form.SubmitButton>
          </FieldGroup>
        </form>
      </form.AppForm>
      {back}
    </AuthShell>
  )
}

/** Opened from the emailed link (a reset or an invite): choose a password, then sign in. */
export function ResetPassword() {
  const navigate = useNavigate()
  const { token, error: linkError } = useSearch({ from: '/(auth)/reset-password' })
  const [error, setError] = useState<Error | null>(null)
  const form = useAppForm({
    defaultValues: { password: '' },
    validators: { onChange: z.object({ password: z.string().min(10, 'At least 10 characters').max(128) }) },
    onSubmit: async ({ value }) => {
      setError(null)
      const { error: failed } = await authClient.resetPassword({ newPassword: value.password, token: token ?? '' })
      if (failed) {
        setError(new Error(failed.message ?? 'Could not save. Try again.'))
        return
      }
      await navigate({ to: '/sign-in', replace: true })
    },
  })

  if (!token || linkError) {
    return (
      <AuthShell>
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">This link has expired</h1>
          <p className="text-sm text-muted-foreground">Ask for a new one and use it within a day.</p>
        </div>
        <Link to="/forgot-password" className="text-sm font-medium text-primary underline-offset-4 hover:underline">
          Send a new link
        </Link>
      </AuthShell>
    )
  }

  return (
    <AuthShell>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">Choose a password</h1>
        <p className="text-sm text-muted-foreground">You’ll use it to sign in.</p>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      )}
      <form.AppForm>
        <form onSubmit={submitWith(form)} noValidate>
          <FieldGroup>
            <form.AppField name="password">
              {(field) => (
                <field.PasswordField
                  label="New password"
                  autoComplete="new-password"
                  maxLength={128}
                  description="At least 10 characters."
                />
              )}
            </form.AppField>
            <form.SubmitButton>Save and sign in</form.SubmitButton>
          </FieldGroup>
        </form>
      </form.AppForm>
    </AuthShell>
  )
}
