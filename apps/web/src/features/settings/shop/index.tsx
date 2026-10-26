import type { WorkspaceSettings } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import { shopsQuery, updateWorkspace, workspaceQuery } from '@/lib/api'
import { ContentSection } from '../components/content-section'
import { browserZone, TimezonePicker } from './timezone-picker'

export function SettingsShop() {
  const { data } = useQuery(workspaceQuery)
  return (
    <ContentSection title="Shop" desc="Your shop’s name and the defaults for new products and orders.">
      {data ? <ShopForm key={JSON.stringify(data)} settings={data} /> : <Skeleton className="h-56 w-full" />}
    </ContentSection>
  )
}

function ShopForm({ settings }: { settings: WorkspaceSettings }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const [name, setName] = useState(settings.name)
  const [currency, setCurrency] = useState(settings.currency)
  const [fee, setFee] = useState(String(settings.deliveryFee))
  const [timezone, setTimezone] = useState(settings.timezone)
  const dirty =
    name !== settings.name ||
    currency !== settings.currency ||
    Number(fee) !== settings.deliveryFee ||
    timezone !== settings.timezone

  const save = useMutation({
    mutationFn: () => updateWorkspace({ name: name.trim(), currency, deliveryFee: Number(fee) || 0, timezone }),
    onSuccess: (saved) => {
      queryClient.setQueryData(workspaceQuery.queryKey, saved)
      // The shop switcher shows the name too.
      void queryClient.invalidateQueries({ queryKey: shopsQuery.queryKey })
      toast.success('Shop settings saved')
    },
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    save.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="flex max-w-lg flex-col gap-6">
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="shop-name">Shop name</FieldLabel>
          <Input
            id="shop-name"
            required
            maxLength={80}
            disabled={!canEdit}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <FieldDescription>Shown at the top of the app.</FieldDescription>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="shop-currency">Currency</FieldLabel>
            <Input
              id="shop-currency"
              required
              maxLength={3}
              disabled={!canEdit}
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
            />
            <FieldDescription>Three-letter code, e.g. NPR, INR, USD. Used for new products.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="shop-fee">Usual delivery charge</FieldLabel>
            <Input
              id="shop-fee"
              inputMode="decimal"
              disabled={!canEdit}
              value={fee}
              onChange={(e) => setFee(e.target.value.replace(/[^\d.]/g, ''))}
            />
            <FieldDescription>Filled in when you confirm an order. You can change it per order.</FieldDescription>
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor="shop-timezone">Time zone</FieldLabel>
          <TimezonePicker id="shop-timezone" value={timezone} onChange={setTimezone} disabled={!canEdit} />
          <FieldDescription>
            Opening hours and the AI’s “we’re closed” replies use it.
            {canEdit && timezone !== browserZone() && (
              <>
                {' '}
                <button
                  type="button"
                  onClick={() => setTimezone(browserZone())}
                  className="underline underline-offset-2 hover:text-foreground"
                >
                  Use {browserZone().replaceAll('_', ' ')}
                </button>
              </>
            )}
          </FieldDescription>
        </Field>
      </FieldGroup>
      {save.error && <p className="text-destructive">{save.error.message}</p>}
      {canEdit && (
        <Button
          type="submit"
          className="self-start"
          disabled={!dirty || !name.trim() || currency.length !== 3 || save.isPending}
        >
          {save.isPending && <Spinner data-icon="inline-start" />}
          Save changes
        </Button>
      )}
    </form>
  )
}
