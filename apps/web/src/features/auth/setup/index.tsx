import { addTeammateBody, createShopBody } from '@omni/shared'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { FieldGroup } from '@/components/ui/field'
import { createShop } from '@/lib/api'
import { authClient } from '@/lib/auth-client'
import { setShopId } from '@/lib/shop'
import { AuthShell } from '../auth-shell'

// The server's rules for a shop and a teammate; the first account always gets a password.
const setupForm = z.object({
  shop: createShopBody.shape.name,
  name: addTeammateBody.shape.name,
  email: addTeammateBody.shape.email,
  password: addTeammateBody.shape.password.unwrap(),
})

/** First run: create the admin account and the first shop. Only reachable while no user exists. */
export function Setup() {
  const navigate = useNavigate()
  const [error, setError] = useState<Error | null>(null)
  const form = useAppForm({
    defaultValues: { shop: '', name: '', email: '', password: '' },
    validators: { onChange: setupForm },
    onSubmit: async ({ value }) => {
      setError(null)
      const { error: failure } = await authClient.signUp.email({
        name: value.name.trim(),
        email: value.email.trim(),
        password: value.password,
      })
      if (failure) {
        setError(new Error(failure.message ?? 'Could not create the account.'))
        return
      }
      try {
        const shop = await createShop({
          name: value.shop.trim(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        })
        setShopId(shop.id)
      } catch {
        // The account exists; the next page asks for a shop again.
      }
      await navigate({ to: '/inbox', replace: true })
    },
  })

  return (
    <AuthShell>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">Set up your inbox</h1>
        <p className="text-sm text-muted-foreground">
          Name your shop and create your account. You can add teammates and more shops afterwards.
        </p>
      </div>
      <form.AppForm>
        <form.FormError error={error} />
        <form onSubmit={submitWith(form)} noValidate>
          <FieldGroup>
            <form.AppField name="shop">
              {(field) => <field.TextField label="Shop name" autoComplete="organization" maxLength={80} />}
            </form.AppField>
            <form.AppField name="name">
              {(field) => <field.TextField label="Your name" autoComplete="name" maxLength={80} />}
            </form.AppField>
            <form.AppField name="email">
              {(field) => <field.TextField label="Email" type="email" autoComplete="email" />}
            </form.AppField>
            <form.AppField name="password">
              {(field) => (
                <field.TextField
                  label="Password"
                  type="password"
                  autoComplete="new-password"
                  maxLength={128}
                  description="At least 10 characters."
                />
              )}
            </form.AppField>
            <form.SubmitButton>Create shop and account</form.SubmitButton>
          </FieldGroup>
        </form>
      </form.AppForm>
    </AuthShell>
  )
}
