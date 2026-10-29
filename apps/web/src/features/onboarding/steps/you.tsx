import { addTeammateBody } from '@omni/shared'
import { useStore } from '@tanstack/react-form'
import { useRef, useState } from 'react'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { ImagePick } from '@/components/image-pick'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { browserZone } from '@/features/settings/shop/timezone-picker'
import { createShop, uploadImage } from '@/lib/api'
import { authClient } from '@/lib/auth-client'
import { setShopId } from '@/lib/shop'
import { YouPreview } from '../preview'
import { StepLayout, type StepProps } from '../step-layout'
import { optional } from './shop'

/** A new install's shop starts with this name until the owner names it in the next step. */
export const PLACEHOLDER_SHOP = 'My shop'

const rules = addTeammateBody.shape
const newAccount = z.object({
  image: z.string().nullable(),
  name: rules.name,
  email: rules.email,
  password: rules.password.unwrap(),
})
const profile = z.object({ image: z.string().nullable(), name: rules.name, email: z.string(), password: z.string() })

/**
 * The person setting up. On a fresh install this creates the owner account (and an unnamed shop, so the next
 * steps have one to save into); once signed in it is just their photo and name.
 */
export function YouStep({ fresh, onNext }: StepProps & { fresh: boolean }) {
  const { data: session } = authClient.useSession()
  const user = session?.user
  const [error, setError] = useState<Error | null>(null)
  // Before sign-in nothing can be uploaded yet: keep the picked photo and upload it once the account exists.
  const photo = useRef<File | null>(null)

  const form = useAppForm({
    defaultValues: { image: user?.image ?? null, name: user?.name ?? '', email: user?.email ?? '', password: '' },
    validators: { onChange: fresh ? newAccount : profile },
    onSubmit: async ({ value }) => {
      setError(null)
      try {
        if (fresh) {
          const { error: failed } = await authClient.signUp.email({
            name: value.name.trim(),
            email: value.email.trim(),
            password: value.password,
          })
          if (failed) throw new Error(failed.message ?? 'Could not create your account.')
          const shop = await createShop({ name: PLACEHOLDER_SHOP, timezone: browserZone() })
          setShopId(shop.id)
          if (photo.current) {
            const { path } = await uploadImage(photo.current)
            await authClient.updateUser({ image: path })
          }
        } else {
          const { error: failed } = await authClient.updateUser({ name: value.name.trim(), image: value.image })
          if (failed) throw new Error(failed.message ?? 'Could not save. Try again.')
        }
        onNext()
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Could not save. Try again.'))
      }
    },
  })
  const pending = useStore(form.store, (s) => s.isSubmitting)
  const values = useStore(form.store, (s) => s.values)

  return (
    <StepLayout
      title={fresh ? 'Welcome! Let’s set up your inbox' : `Welcome, ${user?.name.split(' ')[0] ?? ''}`}
      desc={
        fresh
          ? 'First, your account. You’ll be the owner and can add your team later.'
          : 'Your teammates see this name and photo.'
      }
      next={{ form: 'you-step', pending, label: fresh ? 'Create account' : undefined }}
      preview={<YouPreview name={values.name} image={values.image} />}
    >
      <form.AppForm>
        <form.FormError error={error} />
        <form id="you-step" onSubmit={submitWith(form)} noValidate>
          <FieldGroup>
            <form.AppField name="image">
              {(field) => (
                <Field>
                  <FieldLabel>{optional('Photo')}</FieldLabel>
                  <ImagePick
                    round
                    label="Upload photo"
                    value={field.state.value}
                    onChange={(path) => {
                      if (!path) photo.current = null
                      field.handleChange(path)
                    }}
                    upload={
                      fresh
                        ? async (file) => {
                            photo.current = file
                            return URL.createObjectURL(file)
                          }
                        : undefined
                    }
                  />
                </Field>
              )}
            </form.AppField>
            <form.AppField name="name">
              {(field) => <field.TextField label="Your name" autoComplete="name" maxLength={80} />}
            </form.AppField>
            {fresh ? (
              <>
                <form.AppField name="email">
                  {(field) => <field.TextField label="Email" type="email" autoComplete="email" />}
                </form.AppField>
                <form.AppField name="password">
                  {(field) => (
                    <field.PasswordField
                      label="Password"
                      autoComplete="new-password"
                      maxLength={128}
                      description="At least 10 characters."
                    />
                  )}
                </form.AppField>
              </>
            ) : (
              <Field>
                <FieldLabel htmlFor="you-email">Email</FieldLabel>
                <Input id="you-email" value={user?.email ?? ''} readOnly disabled />
                <FieldDescription>You sign in with this.</FieldDescription>
              </Field>
            )}
          </FieldGroup>
        </form>
      </form.AppForm>
    </StepLayout>
  )
}
