import type { PaymentProviderSetting } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ExternalLink, Globe, KeyRound } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import esewaLogo from '@/assets/brands/esewa.png'
import flutterwaveLogo from '@/assets/brands/flutterwave.png'
import khaltiLogo from '@/assets/brands/khalti.png'
import mollieLogo from '@/assets/brands/mollie.png'
import paypalLogo from '@/assets/brands/paypal.svg'
import paystackLogo from '@/assets/brands/paystack.png'
import razorpayLogo from '@/assets/brands/razorpay.svg'
import stripeLogo from '@/assets/brands/stripe.svg'
import xenditLogo from '@/assets/brands/xendit.svg'
import { SecretValue } from '@/components/secret-value'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { PasswordInput } from '@/components/ui/password-input'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import {
  paymentSettingsQuery,
  removePaymentProvider,
  savePaymentProvider,
  updateWorkspace,
  workspaceQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { CountryPicker, countryName, flag } from '../shop/country-picker'
import { Section } from './section'

type ProviderId = PaymentProviderSetting['provider']

export const META: Record<
  ProviderId,
  {
    label: string
    currencies: string
    keys: { name: string; label: string }[]
    help: string
    url: string
  }
> = {
  esewa: {
    label: 'eSewa',
    currencies: 'NPR',
    keys: [
      { name: 'productCode', label: 'Merchant code' },
      { name: 'secretKey', label: 'Secret key' },
    ],
    help: 'Test mode works straight away with eSewa’s public sandbox. For live payments, use the merchant code and secret key eSewa gives you.',
    url: 'https://developer.esewa.com.np',
  },
  khalti: {
    label: 'Khalti',
    currencies: 'NPR',
    keys: [{ name: 'secretKey', label: 'Secret key' }],
    help: 'Find the key in your Khalti merchant dashboard (test-admin.khalti.com for test mode). Khalti’s minimum is NPR 10.',
    url: 'https://docs.khalti.com/khalti-epayment/',
  },
  stripe: {
    label: 'Card (Stripe)',
    currencies: 'most currencies',
    keys: [{ name: 'secretKey', label: 'Secret key' }],
    help: 'Use a restricted or secret key from the Stripe dashboard. Keys starting with sk_test_ take test payments.',
    url: 'https://dashboard.stripe.com/apikeys',
  },
  paypal: {
    label: 'PayPal',
    currencies: 'USD, EUR, GBP and 22 more',
    keys: [
      { name: 'clientId', label: 'Client ID' },
      { name: 'secretKey', label: 'Secret' },
    ],
    help: 'PayPal Developer → Apps & Credentials. Use the Sandbox app’s keys with test mode on, the Live app’s for real payments.',
    url: 'https://developer.paypal.com/dashboard/applications',
  },
  mollie: {
    label: 'Mollie',
    currencies: 'EUR, GBP and more',
    keys: [{ name: 'secretKey', label: 'API key' }],
    help: 'Mollie → Developers → API keys. A key starting with test_ takes test payments, live_ real ones.',
    url: 'https://my.mollie.com/dashboard/developers/api-keys',
  },
  razorpay: {
    label: 'Razorpay',
    currencies: 'INR and more',
    keys: [
      { name: 'keyId', label: 'Key ID' },
      { name: 'secretKey', label: 'Key secret' },
    ],
    help: 'Razorpay → Account & Settings → API keys. Test keys (rzp_test_) take test payments; UPI works only with live keys.',
    url: 'https://dashboard.razorpay.com/app/website-app-settings/api-keys',
  },
  paystack: {
    label: 'Paystack',
    currencies: 'NGN, GHS, KES, ZAR, USD',
    keys: [{ name: 'secretKey', label: 'Secret key' }],
    help: 'Paystack → Settings → API Keys & Webhooks. Use the test secret key to try it; customers give their email when they pay.',
    url: 'https://dashboard.paystack.com/#/settings/developers',
  },
  flutterwave: {
    label: 'Flutterwave',
    currencies: 'NGN, KES, GHS and more',
    keys: [{ name: 'secretKey', label: 'Secret key' }],
    help: 'Flutterwave → Settings → API keys. Test keys take test payments; customers give their email when they pay.',
    url: 'https://app.flutterwave.com/dashboard/settings/apis/live',
  },
  xendit: {
    label: 'Xendit',
    currencies: 'IDR, PHP, VND, THB, SGD, MYR',
    keys: [{ name: 'secretKey', label: 'Secret key' }],
    help: 'Xendit → Settings → API keys. Create a secret key with write access to payments; test keys take test payments.',
    url: 'https://dashboard.xendit.co/settings/developers#api-keys',
  },
}

/** A provider is for the shop when it works in the shop's country, or worldwide. */
const fitsCountry = (p: PaymentProviderSetting, country: string | null) =>
  !p.countries || (country !== null && p.countries.includes(country))

/** Each provider's logo (from Simple Icons, or the provider's own site). */
const LOGOS: Record<ProviderId, string> = {
  khalti: khaltiLogo,
  esewa: esewaLogo,
  stripe: stripeLogo,
  paypal: paypalLogo,
  mollie: mollieLogo,
  razorpay: razorpayLogo,
  paystack: paystackLogo,
  flutterwave: flutterwaveLogo,
  xendit: xenditLogo,
}

export function ProviderMark({ provider, className }: { provider: ProviderId; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-8 shrink-0 place-items-center overflow-hidden rounded-md border bg-white p-1',
        className,
      )}
    >
      <img src={LOGOS[provider]} alt="" className="max-h-full max-w-full object-contain" />
    </span>
  )
}

/**
 * Payment apps: the customer pays on a payment page and the order is marked paid by itself. The apps for the
 * shop's country come first; an app that's set up always shows; the rest fold away.
 */
export function OnlineSection({
  providers,
  country,
  canEdit,
  publicUrl,
}: {
  providers: PaymentProviderSetting[]
  country: string | null
  canEdit: boolean
  publicUrl: string
}) {
  const queryClient = useQueryClient()
  const setCountry = useMutation({
    mutationFn: (code: string) => updateWorkspace({ country: code }),
    onSuccess: (saved) => {
      queryClient.setQueryData(workspaceQuery.queryKey, saved)
      void queryClient.invalidateQueries({ queryKey: paymentSettingsQuery.queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
  const shown = providers
    .filter((p) => p.enabled || p.hasKeys || fitsCountry(p, country))
    .sort((a, b) => (a.countries ? 0 : 1) - (b.countries ? 0 : 1))
  const elsewhere = providers.filter((p) => !shown.includes(p))
  const local = /\/\/(localhost|127\.|\[::1\])/.test(publicUrl) && providers.some((p) => p.enabled)

  return (
    <Section
      icon={
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          <Globe className="size-4" />
        </span>
      }
      title="Online payments"
      desc="Customers pay on a payment page. Payment apps for your country."
      tag="Marked paid by itself"
      canEdit={canEdit}
    >
      <div className="flex flex-col divide-y">
        <div className="flex items-center justify-between gap-3 py-2.5">
          <span className="text-xs text-muted-foreground">Selling in</span>
          <div className="w-48">
            <CountryPicker
              value={country}
              onChange={(c) => setCountry.mutate(c)}
              disabled={!canEdit || setCountry.isPending}
              placeholder="Pick your country"
            />
          </div>
        </div>
        {shown.map((p) => (
          <AppRow key={p.provider} setting={p} canEdit={canEdit} />
        ))}
        {elsewhere.length > 0 && (
          <Collapsible className="py-2.5">
            <CollapsibleTrigger className="group flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
              <ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
              {elsewhere.length} more for other countries
            </CollapsibleTrigger>
            <CollapsibleContent className="mt-1 flex flex-col divide-y">
              {elsewhere.map((p) => (
                <AppRow key={p.provider} setting={p} canEdit={canEdit} />
              ))}
            </CollapsibleContent>
          </Collapsible>
        )}
        {local && (
          <p className="py-2.5 text-xs text-warning-foreground">
            Payment links open on <code>{publicUrl}</code>, which only works on this computer. Set{' '}
            <code>PUBLIC_URL</code> before sending links to customers.
          </p>
        )}
      </div>
    </Section>
  )
}

/** One payment app: a switch once it has keys, and its keys and test mode opened in place. */
function AppRow({ setting, canEdit }: { setting: PaymentProviderSetting; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const meta = META[setting.provider]
  const [open, setOpen] = useState(false)
  const [keys, setKeys] = useState<Record<string, string>>({})
  const [editing, setEditing] = useState<Record<string, boolean>>({})
  const [testMode, setTestMode] = useState(setting.testMode)
  const typed = meta.keys.every((k) => keys[k.name]?.trim())
  const anyTyped = meta.keys.some((k) => keys[k.name]?.trim())
  // eSewa's sandbox needs no keys; the others can't be switched on without them.
  const ready = setting.hasKeys || (setting.provider === 'esewa' && setting.testMode)
  const fresh = !setting.enabled && !setting.hasKeys
  const refresh = () => queryClient.invalidateQueries({ queryKey: paymentSettingsQuery.queryKey })

  const toggle = useMutation({
    mutationFn: (enabled: boolean) => savePaymentProvider(setting.provider, { enabled, testMode: setting.testMode }),
    onSuccess: refresh,
    onError: (err) => toast.error(err.message),
  })
  const save = useMutation({
    mutationFn: () =>
      savePaymentProvider(setting.provider, {
        enabled: fresh || setting.enabled,
        testMode,
        ...(typed || (setting.hasKeys && anyTyped) ? { credentials: keys } : {}),
      }),
    onSuccess: () => {
      setKeys({})
      setEditing({})
      setOpen(false)
      toast.success(fresh ? `${meta.label} is on` : `${meta.label} saved`)
      void refresh()
    },
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: () => removePaymentProvider(setting.provider),
    onSuccess: () => {
      setOpen(false)
      void refresh()
    },
    onError: (err) => toast.error(err.message),
  })
  const enabled = toggle.isPending ? Boolean(toggle.variables) : setting.enabled
  const where = setting.region
    ? setting.region
    : setting.countries
      ? setting.countries.map((c) => `${flag(c)} ${countryName(c)}`).join(', ')
      : 'Worldwide'
  const usable = setting.hasKeys || typed || (setting.provider === 'esewa' && testMode)

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="py-2.5">
      <div className="flex items-center gap-3">
        <ProviderMark provider={setting.provider} className={cn(!enabled && 'opacity-60')} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2 text-[13px] font-medium">
            {meta.label}
            {enabled && setting.testMode && (
              <span className="rounded-full bg-warning/15 px-1.5 text-[10px] font-medium text-warning-foreground">
                Test mode
              </span>
            )}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {where} · {meta.currencies}
          </span>
        </div>
        {canEdit && (
          <CollapsibleTrigger asChild>
            <Button size="sm" variant={ready ? 'ghost' : 'outline'} className="h-7 text-xs">
              {ready ? 'Keys' : 'Set up'}
            </Button>
          </CollapsibleTrigger>
        )}
        {ready && (
          <Switch
            aria-label={`Use ${meta.label}`}
            checked={enabled}
            disabled={!canEdit || toggle.isPending}
            onCheckedChange={(on) => toggle.mutate(on)}
          />
        )}
      </div>
      {canEdit && (
        <CollapsibleContent>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              save.mutate()
            }}
            className="mt-3 flex flex-col gap-3 rounded-lg bg-muted/40 p-3"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              {meta.keys.map((k) => (
                <Field key={k.name} className={meta.keys.length === 1 ? 'sm:col-span-2' : undefined}>
                  <FieldLabel htmlFor={`${setting.provider}-${k.name}`}>{k.label}</FieldLabel>
                  {setting.hasKeys && !editing[k.name] ? (
                    <SecretValue
                      secret={{ name: 'payment.key', id: setting.provider, field: k.name }}
                      label={k.label}
                      className="bg-background"
                      onEdit={(v) => {
                        setKeys((all) => ({ ...all, [k.name]: v }))
                        setEditing((all) => ({ ...all, [k.name]: true }))
                      }}
                    />
                  ) : (
                    <PasswordInput
                      id={`${setting.provider}-${k.name}`}
                      autoComplete="off"
                      className="bg-background"
                      value={keys[k.name] ?? ''}
                      onChange={(e) => setKeys((v) => ({ ...v, [k.name]: e.target.value }))}
                    />
                  )}
                </Field>
              ))}
            </div>
            <FieldDescription className="flex items-start gap-1.5">
              <KeyRound className="mt-0.75 size-3 shrink-0" />
              <span>
                {meta.help}{' '}
                <a
                  href={meta.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 underline underline-offset-2"
                >
                  Docs <ExternalLink className="size-3" />
                </a>
              </span>
            </FieldDescription>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-[13px]">
                <Switch id={`${setting.provider}-test`} checked={testMode} onCheckedChange={setTestMode} />
                <label htmlFor={`${setting.provider}-test`}>
                  Test mode <span className="text-muted-foreground">(no real money)</span>
                </label>
              </span>
              <div className="flex gap-2">
                {!fresh && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate()}
                  >
                    Remove
                  </Button>
                )}
                <Button
                  type="submit"
                  size="sm"
                  disabled={
                    save.isPending ||
                    (anyTyped && !typed) ||
                    !usable ||
                    (!fresh && !anyTyped && testMode === setting.testMode)
                  }
                >
                  {save.isPending && <Spinner data-icon="inline-start" />}
                  {fresh ? 'Turn on' : 'Save'}
                </Button>
              </div>
            </div>
          </form>
        </CollapsibleContent>
      )}
    </Collapsible>
  )
}
