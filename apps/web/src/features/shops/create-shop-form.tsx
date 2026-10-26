import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { createShop, shopsQuery } from '@/lib/api'

const browserTimezone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return undefined
  }
}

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
  const [name, setName] = useState('')
  const [currency, setCurrency] = useState('')
  const create = useMutation({
    mutationFn: () =>
      createShop({
        name: name.trim(),
        currency: currency.length === 3 ? currency : undefined,
        timezone: browserTimezone(),
      }),
    onSuccess: async (shop) => {
      await queryClient.invalidateQueries({ queryKey: shopsQuery.queryKey })
      onCreated(shop.id)
    },
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    create.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6">
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="new-shop-name">Shop name</FieldLabel>
          <Input
            id="new-shop-name"
            required
            autoFocus
            maxLength={80}
            placeholder="e.g. Pokhara Pashmina"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <FieldDescription>Customers see it on payment pages and in the chat widget.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="new-shop-currency">Currency</FieldLabel>
          <Input
            id="new-shop-currency"
            maxLength={3}
            placeholder="USD"
            value={currency}
            onChange={(e) => setCurrency(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
            className="w-28"
          />
          <FieldDescription>Three-letter code, e.g. NPR, INR, USD. You can change it later.</FieldDescription>
        </Field>
      </FieldGroup>
      {create.error && (
        <Alert variant="destructive">
          <AlertDescription>{create.error.message}</AlertDescription>
        </Alert>
      )}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={!name.trim() || create.isPending} className={onCancel ? '' : 'w-full'}>
          {create.isPending && <Spinner data-icon="inline-start" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}
