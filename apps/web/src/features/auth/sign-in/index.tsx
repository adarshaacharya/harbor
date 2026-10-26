import { useNavigate, useSearch } from '@tanstack/react-router'
import { useState } from 'react'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { FieldGroup } from '@/components/ui/field'
import { authClient } from '@/lib/auth-client'
import { AuthShell } from '../auth-shell'

// Only presence is checked here; whether the password is right is the server's call.
const signInForm = z.object({
  email: z.email('Enter your email address'),
  password: z.string().min(1, 'Enter your password'),
})

export function SignIn() {
  const navigate = useNavigate()
  const { redirect } = useSearch({ from: '/(auth)/sign-in' })
  const [error, setError] = useState<Error | null>(null)
  const form = useAppForm({
    defaultValues: { email: '', password: '' },
    validators: { onChange: signInForm },
    onSubmit: async ({ value }) => {
      setError(null)
      const { data, error: failure } = await authClient.signIn.email({
        email: value.email.trim(),
        password: value.password,
      })
      if (failure) {
        setError(new Error(failure.message ?? 'Could not sign in.'))
        return
      }
      // Connecting an AI app: the auth client is already taking them on to the consent page.
      if ((data as { redirect?: boolean } | null)?.redirect) return
      // Only follow same-app paths, never an external URL from the query string.
      const target = redirect?.startsWith('/') && !redirect.startsWith('//') ? redirect : '/inbox'
      await navigate({ to: target, replace: true })
    },
  })

  return (
    <AuthShell>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">Welcome back</h1>
        <p className="text-sm text-muted-foreground">Sign in to your team inbox.</p>
      </div>
      <form.AppForm>
        <form.FormError error={error} />
        <form onSubmit={submitWith(form)} noValidate>
          <FieldGroup>
            <form.AppField name="email">
              {(field) => <field.TextField label="Email" type="email" autoComplete="email" />}
            </form.AppField>
            <form.AppField name="password">
              {(field) => <field.TextField label="Password" type="password" autoComplete="current-password" />}
            </form.AppField>
            <form.SubmitButton>Sign in</form.SubmitButton>
          </FieldGroup>
        </form>
      </form.AppForm>
      <p className="text-sm text-muted-foreground">New to the team? Ask your admin to add you.</p>
    </AuthShell>
  )
}
