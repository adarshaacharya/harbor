import type { PaymentProviderSetting } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, KeyRound } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { useAbility } from '@/hooks/use-ability'
import { paymentSettingsQuery, savePaymentProvider } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection } from '../components/content-section'

type ProviderId = PaymentProviderSetting['provider']

const META: Record<
  ProviderId,
  {
    label: string
    color: string
    currencies: string
    keys: { name: string; label: string }[]
    help: string
    url: string
  }
> = {
  esewa: {
    label: 'eSewa',
    color: 'bg-[#60BB46]',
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
    color: 'bg-[#5C2D91]',
    currencies: 'NPR',
    keys: [{ name: 'secretKey', label: 'Secret key' }],
    help: 'Find the key in your Khalti merchant dashboard (test-admin.khalti.com for test mode). Khalti’s minimum is NPR 10.',
    url: 'https://docs.khalti.com/khalti-epayment/',
  },
  stripe: {
    label: 'Card (Stripe)',
    color: 'bg-[#635BFF]',
    currencies: 'most currencies',
    keys: [{ name: 'secretKey', label: 'Secret key' }],
    help: 'Use a restricted or secret key from the Stripe dashboard. Keys starting with sk_test_ take test payments.',
    url: 'https://dashboard.stripe.com/apikeys',
  },
}

export function SettingsPayments() {
  const { data } = useQuery(paymentSettingsQuery)
  const local = data && /\/\/(localhost|127\.|\[::1\])/.test(data.publicUrl)
  return (
    <ContentSection
      title="Payments"
      desc="Customers pay online from a link the AI or a teammate sends in the chat. Orders are marked paid automatically."
    >
      {!data && <Skeleton className="h-72" />}
      {local && (
        <p className="rounded-[10px] border border-warning/40 bg-warning/10 px-3.5 py-3 text-warning-foreground">
          Payment links open on <code className="text-xs">{data.publicUrl}</code>, which only works on this computer.
          Set <code className="text-xs">PUBLIC_URL</code> to your public address before sending links to customers.
        </p>
      )}
      {data && (
        <div className="flex flex-col gap-3">
          {data.providers.map((p) => (
            <ProviderCard key={p.provider} setting={p} />
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        A payment only counts once the provider confirms it, so a customer cannot fake one. Cash on delivery and bank
        transfers stay as before: mark those paid on the order.
      </p>
    </ContentSection>
  )
}

function ProviderCard({ setting }: { setting: PaymentProviderSetting }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const meta = META[setting.provider]
  const [keys, setKeys] = useState<Record<string, string>>({})
  const [testMode, setTestMode] = useState(setting.testMode)
  const typed = meta.keys.every((k) => keys[k.name]?.trim())
  const anyTyped = meta.keys.some((k) => keys[k.name]?.trim())
  // eSewa's sandbox needs no keys; everything else does before it can be switched on.
  const usable = setting.hasKeys || typed || (setting.provider === 'esewa' && testMode)

  const save = useMutation({
    mutationFn: (enabled: boolean) =>
      savePaymentProvider(setting.provider, { enabled, testMode, ...(typed ? { credentials: keys } : {}) }),
    onSuccess: (_, enabled) => {
      setKeys({})
      toast.success(`${meta.label} ${enabled ? 'is on' : 'saved'}`)
      void queryClient.invalidateQueries({ queryKey: paymentSettingsQuery.queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
  const enabled = save.isPending ? Boolean(save.variables) : setting.enabled

  return (
    <section className="flex flex-col gap-4 rounded-xl border p-4">
      <div className="flex items-center gap-3">
        <span className={cn('size-9 shrink-0 rounded-[9px]', meta.color)} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2 font-medium text-foreground">
            {meta.label}
            {enabled && (
              <span
                className={cn(
                  'rounded-full px-1.75 py-0.25 text-[11px] font-medium',
                  setting.testMode ? 'bg-warning/15 text-warning-foreground' : 'bg-success/15 text-success-foreground',
                )}
              >
                {setting.testMode ? 'Test mode' : 'Live'}
              </span>
            )}
          </span>
          <span className="text-xs text-muted-foreground">Charges {meta.currencies}</span>
        </div>
        <Switch
          aria-label={`Use ${meta.label}`}
          checked={enabled}
          disabled={!canEdit || save.isPending || (!enabled && !usable)}
          onCheckedChange={(on) => save.mutate(on)}
        />
      </div>
      {canEdit && (
        <div className="flex flex-col gap-3 border-t pt-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {meta.keys.map((k) => (
              <Field key={k.name}>
                <FieldLabel htmlFor={`${setting.provider}-${k.name}`}>{k.label}</FieldLabel>
                <Input
                  id={`${setting.provider}-${k.name}`}
                  type={k.name === 'secretKey' ? 'password' : 'text'}
                  autoComplete="off"
                  placeholder={setting.hasKeys ? 'Saved · type to replace' : ''}
                  value={keys[k.name] ?? ''}
                  onChange={(e) => setKeys((v) => ({ ...v, [k.name]: e.target.value }))}
                />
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
            <Button
              size="sm"
              variant="outline"
              disabled={save.isPending || (anyTyped && !typed) || (!anyTyped && testMode === setting.testMode)}
              onClick={() => save.mutate(setting.enabled)}
            >
              {save.isPending && <Spinner data-icon="inline-start" />}
              Save
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
