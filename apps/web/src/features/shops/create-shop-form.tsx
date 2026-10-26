import { createShopBody } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { createShop, shopsQuery } from '@/lib/api'

const browserTimezone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return undefined
  }
}

// The server's rules for the name; currency may be left empty for now.
const shopForm = z.object({
  name: createShopBody.shape.name,
  currency: z.string().regex(/^([A-Z]{3})?$/, 'Three letters, e.g. NPR'),
})

/** Name and currency for a new shop; everything else is set up inside it. */
export function CreateShopForm({
  onCreated,
  onCancel,
  submitLabel = 'Create shop',
}: {
  onCreated: (shopId: string) => void
  onCancel?: () => void
  submitLabel?: string
}) {
  const queryClient = useQueryClient()
  const create = useMutation({
    mutationFn: createShop,
    onSuccess: async (shop) => {
      await queryClient.invalidateQueries({ queryKey: shopsQuery.queryKey })
      onCreated(shop.id)
    },
  })
  const form = useAppForm({
    defaultValues: { name: '', currency: '' },
    validators: { onChange: shopForm },
    onSubmit: ({ value }) =>
      create.mutateAsync({
        name: value.name.trim(),
        currency: value.currency.length === 3 ? value.currency : undefined,
        timezone: browserTimezone(),
      }),
  })

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-6">
        <FieldGroup>
          <form.AppField name="name">
            {(field) => (
              <field.TextField
                label="Shop name"
                autoFocus
                maxLength={80}
                placeholder="e.g. Pokhara Pashmina"
                description="Customers see it on payment pages and in the chat widget."
              />
            )}
          </form.AppField>
          <form.AppField
            name="currency"
            listeners={{
              onChange: ({ value, fieldApi }) => {
                const code = value.toUpperCase().replace(/[^A-Z]/g, '')
                if (code !== value) fieldApi.setValue(code)
              },
            }}
          >
            {(field) => (
              <field.TextField
                label="Currency"
                maxLength={3}
                placeholder="USD"
                className="[&_input]:w-28"
                description="Three-letter code, e.g. NPR, INR, USD. You can change it later."
              />
            )}
          </form.AppField>
        </FieldGroup>
        <form.FormError error={create.error} />
        <div className="flex justify-end gap-2">
          {onCancel && (
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <form.SubmitButton className={onCancel ? '' : 'w-full'}>{submitLabel}</form.SubmitButton>
        </div>
      </form>
    </form.AppForm>
  )
}
