import { addTeammateBody } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useRef, useState } from 'react'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { ImagePick } from '@/components/image-pick'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ConfirmCode } from '@/features/auth/confirm-code'
import { browserZone } from '@/features/settings/shop/timezone-picker'
import { createShop, uploadImage } from '@/lib/api'
import { authClient, type OwnerClaim } from '@/lib/auth-client'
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

/** What shows the server this is the install's owner: see `OwnerClaim`. */
export type OwnerProof = { claim: OwnerClaim; code?: string }

/**
 * The person setting up. On a fresh install this creates the owner account (and an unnamed shop, so the next
 * steps have one to save into); once signed in it is just their photo and name.
 */
export function YouStep({ fresh, owner, onNext }: StepProps & { fresh: boolean; owner?: OwnerProof }) {
  const { data: session } = authClient.useSession()
  const user = session?.user
  const [error, setError] = useState<Error | null>(null)
  // Before sign-in nothing can be uploaded yet: keep the picked photo and upload it once the account exists.
  const photo = useRef<File | null>(null)
  // With email set up, the new account confirms its address with a code before it is signed in.
  const [confirming, setConfirming] = useState<string | null>(null)

  /** The account is signed in: start its shop and save the photo picked before it existed. */
  const startShop = async () => {
    const shop = await createShop({ name: PLACEHOLDER_SHOP, timezone: browserZone() })
    setShopId(shop.id)
    if (photo.current) {
      const { path } = await uploadImage(photo.current)
      await authClient.updateUser({ image: path })
    }
    onNext()
  }

  const form = useAppForm({
    defaultValues: { image: user?.image ?? null, name: user?.name ?? '', email: user?.email ?? '', password: '' },
    validators: { onChange: fresh ? newAccount : profile },
    onSubmit: async ({ value }) => {
      setError(null)
      try {
        if (fresh) {
          const { data, error: failed } = await authClient.signUp.email(
            { name: value.name.trim(), email: value.email.trim(), password: value.password },
            owner?.code ? { headers: { 'x-setup-code': owner.code } } : undefined,
          )
          if (failed) throw new Error(failed.message ?? 'Could not create your account.')
          if (!data?.token) return setConfirming(value.email.trim())
          return await startShop()
        }
        const { error: failed } = await authClient.updateUser({ name: value.name.trim(), image: value.image })
        if (failed) throw new Error(failed.message ?? 'Could not save. Try again.')
        onNext()
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Could not save. Try again.'))
      }
    },
  })
  const pending = useStore(form.store, (s) => s.isSubmitting)
  const values = useStore(form.store, (s) => s.values)

  if (confirming)
    return (
      <StepLayout
        title="Confirm your email"
        desc="So we know it’s you, and your emails reach you."
        // A typo? Going back and signing up again replaces the unconfirmed account.
        onBack={() => setConfirming(null)}
        next={{ label: 'Continue', disabled: true, hint: 'Continues once the code is in' }}
        preview={<YouPreview name={values.name} image={values.image} />}
      >
        <ConfirmCode
          email={confirming}
          onConfirmed={() =>
            void startShop().catch(() => setError(new Error('Could not start your shop. Reload the page.')))
          }
        />
        <form.AppForm>
          <form.FormError error={error} />
        </form.AppForm>
      </StepLayout>
    )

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
                  {(field) => (
                    <field.TextField
                      label="Email"
                      type="email"
                      autoComplete="email"
                      description={owner?.claim === 'email' ? 'The one you gave when installing.' : undefined}
                    />
                  )}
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
