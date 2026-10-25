import { useNavigate } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { authClient } from '@/lib/auth-client'
import { AuthShell } from '../auth-shell'

/** First run: create the admin account. Only reachable while no user exists. */
export function Setup() {
  const navigate = useNavigate()
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState(false)
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setPending(true)
    setError(undefined)
    const { error: failure } = await authClient.signUp.email(form)
    setPending(false)
    if (failure) {
      setError(failure.message ?? 'Could not create the account.')
      return
    }
    await navigate({ to: '/inbox', replace: true })
  }

  return (
    <AuthShell>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">Set up your inbox</h1>
        <p className="text-sm text-muted-foreground">Create the admin account. You can add teammates afterwards.</p>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <form onSubmit={onSubmit}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="name">Your name</FieldLabel>
            <Input id="name" autoComplete="name" required value={form.name} onChange={set('name')} />
          </Field>
          <Field>
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <Input id="email" type="email" autoComplete="email" required value={form.email} onChange={set('email')} />
          </Field>
          <Field>
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              minLength={10}
              required
              value={form.password}
              onChange={set('password')}
            />
            <FieldDescription>At least 10 characters.</FieldDescription>
          </Field>
          <Button type="submit" disabled={pending}>
            {pending && <Spinner data-icon="inline-start" />}
            Create admin account
          </Button>
        </FieldGroup>
      </form>
    </AuthShell>
  )
}
