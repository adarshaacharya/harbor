import type { AiSettings } from '@omni/shared'
import { useStore } from '@tanstack/react-form'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { FieldGroup } from '@/components/ui/field'
import { BUSINESS } from '@/features/train/ai-profile'
import { aiSettingsQuery, onboardingQuery, updateAiSettings } from '@/lib/api'
import { SellingPreview } from '../preview'
import { StepLayout, type StepProps } from '../step-layout'
import { optional } from './shop'

const sellingForm = z.object({
  delivery: z.string().trim().min(1, 'Say how you deliver, even “Pickup only”').max(2000),
  payments: z.string().trim().min(1, 'Say how customers pay').max(1000),
  returns: z.string().trim().max(1000),
  hours: z.string().trim().max(500),
  location: z.string().trim().max(500),
  contact: z.string().trim().max(500),
})

const placeholder = (key: string) => BUSINESS.find((b) => b.key === key)?.placeholder

/** What customers ask before they buy: delivery, payment, returns, and where and when to find the shop. */
export function SellingStep({ ai, onNext, onBack }: StepProps & { ai: AiSettings }) {
  const queryClient = useQueryClient()
  const [error, setError] = useState<Error | null>(null)
  const b = ai.business
  const form = useAppForm({
    defaultValues: {
      delivery: b.delivery ?? '',
      payments: b.payments ?? '',
      returns: b.returns ?? '',
      hours: b.hours ?? '',
      location: b.location ?? '',
      contact: b.contact ?? '',
    },
    validators: { onChange: sellingForm },
    onSubmit: async ({ value }) => {
      setError(null)
      try {
        const business = Object.fromEntries(Object.entries({ ...b, ...value }).filter(([, v]) => v?.trim()))
        queryClient.setQueryData(aiSettingsQuery.queryKey, await updateAiSettings({ business }))
        await queryClient.invalidateQueries({ queryKey: onboardingQuery.queryKey })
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
      title="How you sell"
      desc="Customers ask about these most. The AI answers with your words, so keep them true and short."
      onBack={onBack}
      next={{ form: 'selling-step', pending }}
      preview={<SellingPreview delivery={values.delivery} payments={values.payments} returns={values.returns} />}
    >
      <form.AppForm>
        <form.FormError error={error} />
        <form id="selling-step" onSubmit={submitWith(form)} noValidate>
          <FieldGroup>
            <form.AppField name="delivery">
              {(field) => (
                <field.TextareaField label="Delivery" rows={3} maxLength={2000} placeholder={placeholder('delivery')} />
              )}
            </form.AppField>
            <form.AppField name="payments">
              {(field) => (
                <field.TextareaField label="Payment" rows={2} maxLength={1000} placeholder={placeholder('payments')} />
              )}
            </form.AppField>
            <form.AppField name="returns">
              {(field) => (
                <field.TextareaField
                  label={optional('Returns and exchanges')}
                  rows={2}
                  maxLength={1000}
                  placeholder={placeholder('returns')}
                />
              )}
            </form.AppField>
            <div className="grid gap-4 sm:grid-cols-2">
              <form.AppField name="hours">
                {(field) => (
                  <field.TextField
                    label={optional('Opening hours')}
                    maxLength={500}
                    placeholder="e.g. Sun–Fri 10am–7pm"
                  />
                )}
              </form.AppField>
              <form.AppField name="location">
                {(field) => (
                  <field.TextField
                    label={optional('Location')}
                    maxLength={500}
                    placeholder="e.g. New Road, Kathmandu"
                  />
                )}
              </form.AppField>
            </div>
            <form.AppField name="contact">
              {(field) => (
                <field.TextField
                  label={optional('Phone or website')}
                  maxLength={500}
                  placeholder={placeholder('contact')}
                />
              )}
            </form.AppField>
          </FieldGroup>
        </form>
      </form.AppForm>
    </StepLayout>
  )
}
