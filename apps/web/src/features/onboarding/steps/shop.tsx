import { type AiSettings, SHOP_CATEGORIES, shopExamples, type WorkspaceSettings } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { ImagePick } from '@/components/image-pick'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { guessCountry } from '@/features/settings/shop/country-picker'
import { CurrencyPicker, guessCurrency } from '@/features/settings/shop/currency-picker'
import { browserZone, TimezonePicker } from '@/features/settings/shop/timezone-picker'
import {
  aiSettingsQuery,
  onboardingQuery,
  shopsQuery,
  updateAiSettings,
  updateWorkspace,
  workspaceQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { ShopPreview } from '../preview'
import { StepLayout, type StepProps } from '../step-layout'
import { SiteReader } from './site-reader'
import { PLACEHOLDER_SHOP } from './you'

const shopForm = z.object({
  logo: z.string().nullable(),
  name: z.string().trim().min(1, 'Name your shop').max(80),
  category: z.string().trim().min(1, 'Pick what kind of shop it is').max(80),
  about: z.string().trim().max(2000),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Pick a currency'),
  timezone: z.string().min(1),
})

export const optional = (label: string) => (
  <>
    {label}
    <span className="font-normal text-muted-foreground">Optional</span>
  </>
)

/** Who the shop is: the name and logo customers see, what it sells, and the money and clock it runs on. */
export function ShopStep({
  workspace,
  ai,
  onNext,
  onBack,
}: StepProps & { workspace: WorkspaceSettings; ai: AiSettings }) {
  const queryClient = useQueryClient()
  const [error, setError] = useState<Error | null>(null)
  // A shop fresh from setup still has the defaults; guess from this browser instead.
  const fresh = !ai.business.category
  const timezone = fresh && workspace.timezone === 'UTC' ? browserZone() : workspace.timezone
  const currency =
    fresh && workspace.currency === 'USD' ? (guessCurrency(timezone) ?? workspace.currency) : workspace.currency
  const category = ai.business.category ?? ''
  const [other, setOther] = useState(Boolean(category) && !(SHOP_CATEGORIES as readonly string[]).includes(category))

  const form = useAppForm({
    defaultValues: {
      logo: workspace.logo,
      name: workspace.name === PLACEHOLDER_SHOP ? '' : workspace.name,
      category,
      about: ai.business.about ?? '',
      currency,
      timezone,
    },
    validators: { onChange: shopForm },
    onSubmit: async ({ value }) => {
      setError(null)
      try {
        const business = Object.fromEntries(
          Object.entries({ ...ai.business, category: value.category, about: value.about }).filter(([, v]) => v?.trim()),
        )
        const [nextWorkspace, nextAi] = await Promise.all([
          updateWorkspace({
            name: value.name.trim(),
            logo: value.logo,
            currency: value.currency,
            timezone: value.timezone,
            // Most shops sell where they are; changeable in Settings → Shop.
            ...(workspace.country ? {} : { country: guessCountry(value.timezone) }),
          }),
          updateAiSettings({ business }),
        ])
        queryClient.setQueryData(workspaceQuery.queryKey, nextWorkspace)
        queryClient.setQueryData(aiSettingsQuery.queryKey, nextAi)
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: onboardingQuery.queryKey }),
          queryClient.invalidateQueries({ queryKey: shopsQuery.queryKey }),
        ])
        onNext()
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Could not save. Try again.'))
      }
    },
  })
  const pending = useStore(form.store, (s) => s.isSubmitting)
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)
  const values = useStore(form.store, (s) => s.values)

  return (
    <StepLayout
      title="Your shop"
      desc="Customers see the name and logo. The AI uses the rest."
      onBack={onBack}
      next={{ form: 'shop-step', pending }}
      preview={<ShopPreview logo={values.logo} name={values.name} category={values.category} />}
    >
      <form.AppForm>
        <form.FormError error={error} />
        <form id="shop-step" onSubmit={submitWith(form)} noValidate>
          <FieldGroup>
            <SiteReader onName={(name) => !form.state.values.name.trim() && form.setFieldValue('name', name)} />
            <form.AppField name="logo">
              {(field) => (
                <Field>
                  <FieldLabel>{optional('Logo')}</FieldLabel>
                  <ImagePick label="Upload logo" value={field.state.value} onChange={field.handleChange} />
                </Field>
              )}
            </form.AppField>
            <form.AppField name="name">
              {(field) => <field.TextField label="Shop name" maxLength={80} autoComplete="organization" />}
            </form.AppField>
            <form.AppField name="category">
              {(field) => {
                const invalid = submitted && !field.state.meta.isValid
                const pick = (c: string) => {
                  setOther(false)
                  field.handleChange(c)
                }
                return (
                  <Field data-invalid={invalid}>
                    <FieldLabel id="category-label">What kind of shop?</FieldLabel>
                    <fieldset aria-labelledby="category-label" className="flex flex-wrap gap-2">
                      {SHOP_CATEGORIES.map((c) => (
                        <Chip key={c} selected={!other && field.state.value === c} onClick={() => pick(c)}>
                          {c}
                        </Chip>
                      ))}
                      <Chip
                        selected={other}
                        onClick={() => {
                          setOther(true)
                          field.handleChange('')
                        }}
                      >
                        Something else
                      </Chip>
                    </fieldset>
                    {other && (
                      <Input
                        autoFocus
                        aria-label="Kind of shop"
                        value={field.state.value}
                        onChange={(e) => field.handleChange(e.target.value)}
                        maxLength={80}
                        placeholder="e.g. Bike parts"
                        className="mt-1 sm:max-w-xs"
                      />
                    )}
                    {invalid && <FieldError errors={field.state.meta.errors as { message?: string }[]} />}
                  </Field>
                )
              }}
            </form.AppField>
            <form.AppField name="about">
              {(field) => (
                <field.TextareaField
                  label={optional('What you sell')}
                  rows={2}
                  maxLength={2000}
                  placeholder={shopExamples(workspace).about}
                />
              )}
            </form.AppField>
            <div className="grid gap-4 sm:grid-cols-2">
              <form.AppField name="currency">
                {(field) => (
                  <Field>
                    <FieldLabel htmlFor="currency">Currency</FieldLabel>
                    <CurrencyPicker id="currency" value={field.state.value} onChange={field.handleChange} />
                  </Field>
                )}
              </form.AppField>
              <form.AppField name="timezone">
                {(field) => (
                  <Field>
                    <FieldLabel htmlFor="timezone">Time zone</FieldLabel>
                    <TimezonePicker id="timezone" value={field.state.value} onChange={field.handleChange} />
                  </Field>
                )}
              </form.AppField>
            </div>
          </FieldGroup>
        </form>
      </form.AppForm>
    </StepLayout>
  )
}

function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'rounded-full border px-3 py-1.5 text-sm transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
        selected ? 'border-primary bg-primary/[0.06] font-medium text-primary' : 'text-foreground hover:bg-accent/60',
      )}
    >
      {children}
    </button>
  )
}
