import { firstPasswordBody } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { ImagePick } from '@/components/image-pick'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { setFirstPassword, shopsQuery } from '@/lib/api'
import { authClient } from '@/lib/auth-client'
import { useShopId } from '@/lib/shop'
import { AuthShell } from '../auth-shell'

const welcomeForm = z.object({
  image: z.string().nullable(),
  name: z.string().trim().min(1, 'Add your name').max(80),
  password: firstPasswordBody.shape.password,
})

/** A teammate's first sign-in: their own password instead of the one they were given, plus photo and name. */
export function Welcome() {
  const navigate = useNavigate()
  const { data: session } = authClient.useSession()
  const { data: shops } = useQuery(shopsQuery)
  const shopId = useShopId()
  const shop = shops?.shops.find((s) => s.id === shopId)?.name
  const [error, setError] = useState<Error | null>(null)
  const form = useAppForm({
    defaultValues: { image: session?.user.image ?? null, name: session?.user.name ?? '', password: '' },
    validators: { onChange: welcomeForm },
    onSubmit: async ({ value }) => {
      setError(null)
      try {
        await setFirstPassword(value.password)
        await authClient.updateUser({ name: value.name.trim(), image: value.image })
        await authClient.getSession({ query: { disableCookieCache: true } })
        await navigate({ to: '/inbox', replace: true })
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Could not save. Try again.'))
      }
    },
  })

  return (
    <AuthShell>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">{shop ? `Welcome to ${shop}` : 'Welcome'}</h1>
        <p className="text-sm text-muted-foreground">Make the account yours.</p>
      </div>
      <form.AppForm>
        <form.FormError error={error} />
        <form onSubmit={submitWith(form)} noValidate>
          <FieldGroup>
            <form.AppField name="image">
              {(field) => (
                <Field>
                  <FieldLabel>Photo</FieldLabel>
                  <ImagePick round label="Upload photo" value={field.state.value} onChange={field.handleChange} />
                </Field>
              )}
            </form.AppField>
            <form.AppField name="name">
              {(field) => <field.TextField label="Your name" autoComplete="name" maxLength={80} />}
            </form.AppField>
            <form.AppField name="password">
              {(field) => (
                <field.PasswordField
                  label="New password"
                  autoComplete="new-password"
                  maxLength={128}
                  description="At least 10 characters. Replaces the one you were given."
                />
              )}
            </form.AppField>
            <form.SubmitButton>Continue</form.SubmitButton>
          </FieldGroup>
        </form>
      </form.AppForm>
    </AuthShell>
  )
}
