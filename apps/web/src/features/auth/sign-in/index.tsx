import { Link, useNavigate, useRouteContext, useSearch } from '@tanstack/react-router'
import { useState } from 'react'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { authClient } from '@/lib/auth-client'
import { AuthShell } from '../auth-shell'
import { ConfirmCode } from '../confirm-code'

// Only presence is checked here; whether the password is right is the server's call.
const signInForm = z.object({
  email: z.email('Enter your email address'),
  password: z.string().min(1, 'Enter your password'),
})

/**
 * Where to go after signing in: the page they were sent from, only when it stays on this app (never an outside
 * URL from the query string, including tricks like "/\\evil.com").
 */
export function afterSignIn(redirect?: string) {
  if (!redirect?.startsWith('/')) return '/inbox'
  const url = new URL(redirect, window.location.origin)
  if (url.origin !== window.location.origin || url.pathname.startsWith('/sign-in')) return '/inbox'
  return `${url.pathname}${url.search}${url.hash}`
}

export function SignIn() {
  const navigate = useNavigate()
  const { redirect } = useSearch({ from: '/(auth)/sign-in' })
  const { canEmail } = useRouteContext({ from: '/(auth)/sign-in' })
  const [error, setError] = useState<Error | null>(null)
  // An account that hasn't confirmed its email yet does it here, with a code, then carries on signing in.
  const [confirming, setConfirming] = useState<string | null>(null)
  const done = () => navigate({ href: afterSignIn(redirect), replace: true })
  const form = useAppForm({
    defaultValues: { email: '', password: '' },
    validators: { onChange: signInForm },
    onSubmit: async ({ value }) => {
      setError(null)
      const { data, error: failure } = await authClient.signIn.email({
        email: value.email.trim(),
        password: value.password,
      })
      if (failure?.code === 'EMAIL_NOT_VERIFIED') return setConfirming(value.email.trim())
      if (failure) {
        setError(new Error(failure.message ?? 'Could not sign in.'))
        return
      }
      // Connecting an AI app: the auth client is already taking them on to the consent page.
      if ((data as { redirect?: boolean } | null)?.redirect) return
      // `href`, not `to`: the saved path can carry its own query, like ?tab=usage.
      await done()
    },
  })

  if (confirming)
    return (
      <AuthShell>
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">Confirm your email</h1>
          <p className="text-sm text-muted-foreground">One last step before your inbox.</p>
        </div>
        <ConfirmCode email={confirming} send onConfirmed={() => void done()} />
        <Button variant="ghost" className="self-start" onClick={() => setConfirming(null)}>
          Use a different account
        </Button>
      </AuthShell>
    )

  return (
    <AuthShell>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">Welcome back</h1>
        <p className="text-sm text-muted-foreground">Sign in to your inbox.</p>
      </div>
      <form.AppForm>
        <form.FormError error={error} />
        <form onSubmit={submitWith(form)} noValidate>
          <FieldGroup>
            <form.AppField name="email">
              {(field) => <field.TextField label="Email" type="email" autoComplete="email" />}
            </form.AppField>
            <form.AppField name="password">
              {(field) => (
                <field.PasswordField
                  label="Password"
                  autoComplete="current-password"
                  description={
                    canEmail ? (
                      <Link to="/forgot-password" className="text-foreground underline-offset-4 hover:underline">
                        Forgot password?
                      </Link>
                    ) : undefined
                  }
                />
              )}
            </form.AppField>
            <form.SubmitButton>Sign in</form.SubmitButton>
          </FieldGroup>
        </form>
      </form.AppForm>
      <p className="text-sm text-muted-foreground">
        {canEmail
          ? 'New to the team? Ask your admin to invite you.'
          : 'Forgot your password or new here? Ask your admin.'}
      </p>
    </AuthShell>
  )
}
