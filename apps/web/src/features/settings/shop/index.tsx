import { type WorkspaceSettings, workspaceSettingsBody } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { ImagePick } from '@/components/image-pick'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { shopsQuery, updateWorkspace, workspaceQuery } from '@/lib/api'
import { ContentSection } from '../components/content-section'
import { BrandColorPick } from './brand-color-pick'
import { CountryPicker } from './country-picker'
import { CurrencyPicker } from './currency-picker'
import { SalePagesCard } from './sale-pages'
import { ShopPageCard } from './shop-page'
import { ShopTaxCard } from './tax'
import { browserZone, TimezonePicker } from './timezone-picker'

const rules = workspaceSettingsBody.shape

// The delivery charge is typed as text so "12." survives while typing, then checked as a number.
const shopForm = z.object({
  logo: rules.logo.unwrap(),
  brandColor: rules.brandColor.unwrap(),
  name: rules.name.unwrap(),
  currency: rules.currency.unwrap(),
  country: rules.country.unwrap(),
  deliveryFee: z
    .string()
    .transform((v) => Number(v) || 0)
    .pipe(rules.deliveryFee.unwrap()),
  // Empty means no target.
  salesTarget: z
    .string()
    .transform((v) => Number(v) || null)
    .pipe(rules.salesTarget.unwrap()),
  timezone: rules.timezone.unwrap(),
  quietHours: rules.quietHours.unwrap(),
  sendingCap: z
    .string()
    .transform((v) => Number(v) || 0)
    .pipe(rules.sendingCap.unwrap()),
})

export function SettingsShop() {
  const { data } = useQuery(workspaceQuery)
  const canEdit = useAbility().can('update', 'Workspace')
  return (
    <ContentSection title="Shop" desc="Your shop’s name and the defaults for new products and orders.">
      {data ? <ShopForm key={JSON.stringify(data)} settings={data} /> : <Skeleton className="h-56 w-full" />}
      <ShopTaxCard canEdit={canEdit} />
      {data && <ShopPageCard settings={data} canEdit={canEdit} />}
      {data && <SalePagesCard settings={data} canEdit={canEdit} />}
    </ContentSection>
  )
}

function ShopForm({ settings }: { settings: WorkspaceSettings }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')

  const save = useMutation({
    mutationFn: updateWorkspace,
    onSuccess: (saved) => {
      queryClient.setQueryData(workspaceQuery.queryKey, saved)
      // The shop switcher shows the name too.
      void queryClient.invalidateQueries({ queryKey: shopsQuery.queryKey })
      toast.success('Shop settings saved')
    },
  })
  const form = useAppForm({
    defaultValues: {
      logo: settings.logo,
      brandColor: settings.brandColor,
      name: settings.name,
      currency: settings.currency,
      country: settings.country,
      deliveryFee: String(settings.deliveryFee),
      salesTarget: settings.salesTarget ? String(settings.salesTarget) : '',
      timezone: settings.timezone,
      quietHours: settings.quietHours,
      sendingCap: String(settings.sendingCap),
    },
    validators: { onChange: shopForm },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        logo: value.logo,
        brandColor: value.brandColor,
        name: value.name.trim(),
        currency: value.currency,
        country: value.country,
        deliveryFee: Number(value.deliveryFee) || 0,
        salesTarget: Number(value.salesTarget) || null,
        timezone: value.timezone,
        quietHours: value.quietHours,
        sendingCap: Number(value.sendingCap) || 0,
      })
      form.reset(value)
    },
  })
  const dirty = useStore(form.store, (s) => !s.isDefaultValue)
  const canSubmit = useStore(form.store, (s) => s.canSubmit)

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex max-w-lg flex-col gap-6">
        <FieldGroup>
          <form.AppField name="logo">
            {(field) => (
              <Field>
                <FieldLabel>Logo</FieldLabel>
                <ImagePick
                  label="Upload logo"
                  value={field.state.value}
                  onChange={field.handleChange}
                  disabled={!canEdit}
                />
              </Field>
            )}
          </form.AppField>
          <form.Field name="brandColor">
            {(field) => (
              <Field>
                <FieldLabel>Colour</FieldLabel>
                <BrandColorPick value={field.state.value} onChange={field.handleChange} disabled={!canEdit} />
                {field.state.meta.errors[0] && (
                  <p className="text-xs text-destructive">{String(field.state.meta.errors[0]?.message ?? '')}</p>
                )}
              </Field>
            )}
          </form.Field>
          <form.AppField name="name">
            {(field) => (
              <field.TextField
                label="Shop name"
                maxLength={80}
                disabled={!canEdit}
                description="Shown at the top of the app."
              />
            )}
          </form.AppField>
          <div className="grid gap-4 sm:grid-cols-2">
            <form.AppField name="country">
              {(field) => (
                <Field>
                  <FieldLabel htmlFor="country">Country</FieldLabel>
                  <CountryPicker
                    id="country"
                    value={field.state.value}
                    onChange={field.handleChange}
                    disabled={!canEdit}
                  />
                  <FieldDescription>Where you sell. Picks the local payment apps.</FieldDescription>
                </Field>
              )}
            </form.AppField>
            <form.AppField name="currency">
              {(field) => (
                <Field>
                  <FieldLabel htmlFor="currency">Currency</FieldLabel>
                  <CurrencyPicker
                    id="currency"
                    value={field.state.value}
                    onChange={field.handleChange}
                    disabled={!canEdit}
                  />
                  <FieldDescription>Used for new products.</FieldDescription>
                </Field>
              )}
            </form.AppField>
            <form.AppField
              name="deliveryFee"
              listeners={{
                onChange: ({ value, fieldApi }) => {
                  const fee = value.replace(/[^\d.]/g, '')
                  if (fee !== value) fieldApi.setValue(fee)
                },
              }}
            >
              {(field) => (
                <field.TextField
                  label="Usual delivery charge"
                  inputMode="decimal"
                  disabled={!canEdit}
                  description="Filled in when you confirm an order. You can change it per order."
                />
              )}
            </form.AppField>
            <form.AppField
              name="salesTarget"
              listeners={{
                onChange: ({ value, fieldApi }) => {
                  const target = value.replace(/[^\d.]/g, '')
                  if (target !== value) fieldApi.setValue(target)
                },
              }}
            >
              {(field) => (
                <field.TextField
                  label="Monthly sales target"
                  inputMode="decimal"
                  placeholder="None"
                  disabled={!canEdit}
                  description="Today shows how the month is going."
                />
              )}
            </form.AppField>
          </div>
          <form.Field name="timezone">
            {(field) => (
              <Field>
                <FieldLabel htmlFor="shop-timezone">Time zone</FieldLabel>
                <TimezonePicker
                  id="shop-timezone"
                  value={field.state.value}
                  onChange={field.handleChange}
                  disabled={!canEdit}
                />
                <FieldDescription>
                  Opening hours and the AI’s “we’re closed” replies use it.
                  {canEdit && field.state.value !== browserZone() && (
                    <>
                      {' '}
                      <button
                        type="button"
                        onClick={() => field.handleChange(browserZone())}
                        className="underline underline-offset-2 hover:text-foreground"
                      >
                        Use {browserZone().replaceAll('_', ' ')}
                      </button>
                    </>
                  )}
                </FieldDescription>
              </Field>
            )}
          </form.Field>
          <Field>
            <FieldLabel htmlFor="quiet-from">Quiet hours</FieldLabel>
            <div className="flex items-center gap-2">
              {(['from', 'to'] as const).map((end, i) => (
                <form.Field key={end} name={`quietHours.${end}`}>
                  {(field) => (
                    <>
                      {i === 1 && <span className="text-muted-foreground">to</span>}
                      <Input
                        id={`quiet-${end}`}
                        type="time"
                        aria-label={end === 'from' ? 'Quiet from' : 'Quiet until'}
                        value={field.state.value}
                        disabled={!canEdit}
                        onChange={(e) => field.handleChange(e.target.value)}
                        className="w-32"
                      />
                    </>
                  )}
                </form.Field>
              ))}
            </div>
            <FieldDescription>
              The AI starts no follow-ups with customers in these hours. Replies to customers who write are not
              affected.
            </FieldDescription>
          </Field>
          <form.Field name="sendingCap">
            {(field) => (
              <Field>
                <FieldLabel htmlFor="sending-cap">Messages you start, per customer per week</FieldLabel>
                <Input
                  id="sending-cap"
                  inputMode="numeric"
                  value={field.state.value}
                  disabled={!canEdit}
                  onChange={(e) => field.handleChange(e.target.value.replace(/\D/g, '').slice(0, 2))}
                  className="w-20"
                />
                <FieldDescription>
                  Broadcasts and follow-ups. Replies and messages about an order or booking don’t count. 0 = no limit.
                </FieldDescription>
              </Field>
            )}
          </form.Field>
        </FieldGroup>
        <form.FormError error={save.error} />
        {canEdit && (
          <form.SubmitButton className="self-start" disabled={!dirty || !canSubmit}>
            Save changes
          </form.SubmitButton>
        )}
      </form>
    </form.AppForm>
  )
}
