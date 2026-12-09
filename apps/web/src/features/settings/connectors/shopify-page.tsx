import { type CatalogSourceItem, type SheetPreview, shopifyConnectBody } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowLeft, CircleHelp, ExternalLink, Package, ShoppingBag, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import shopifyLogo from '@/assets/brands/shopify.svg'
import { SecretValue } from '@/components/secret-value'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/password-input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { catalogRunsQuery, catalogSourceQuery, connectShopifyStore, previewShopifyStore } from '@/lib/api'
import { SettingsBox } from '../components/content-section'
import { ActivityFeed, SourceStats } from './activity-feed'
import { CurrencyWarning } from './currency-warning'
import { useReplaceConfirm } from './replace-confirm'
import { SavedOrNew } from './saved-source'
import { Preview } from './sheet-page'
import { Fact, Header, SyncButton, Title } from './woocommerce-page'

const title = <Title logo={shopifyLogo} name="Shopify" />

/** The access the app needs: products and stock, orders, checkout links and discount codes. */
const SCOPES =
  'read_products,read_inventory,read_orders,write_orders,write_draft_orders,read_discounts,read_merchant_managed_fulfillment_orders,write_merchant_managed_fulfillment_orders,read_shipping,read_returns,write_returns'

/** Settings → Connectors → Shopify: the store products and stock sync from. */
export function ShopifyPage() {
  const { data, isPending } = useQuery(catalogSourceQuery)
  const source = data?.source
  const connected = source?.kind === 'shopify' ? source : null
  const saved = data?.saved.find((s) => s.kind === 'shopify')
  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-2">
        <Link
          to="/settings/connectors"
          className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          Connectors
        </Link>
        {isPending ? (
          <Skeleton className="h-10 w-72 rounded-lg" />
        ) : connected ? (
          <Header source={connected} title={title} />
        ) : (
          <>
            {title}
            <p className="text-pretty text-muted-foreground">
              Sell what’s in your Shopify store. Products and stock stay in sync; confirmed chat orders go to the store.
            </p>
          </>
        )}
      </div>
      {!isPending &&
        (connected ? (
          <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)] lg:gap-10">
            <div className="flex flex-col gap-7">
              <CurrencyWarning store="Shopify" />
              <SourceStats products={connected.products} />
              <section className="flex flex-col gap-2.5">
                <h3 className="text-[13px] font-semibold text-foreground">How it syncs</h3>
                <SettingsBox className="divide-y">
                  <Fact icon={<Package />} label="Products & stock">
                    {connected.instantUpdates ? (
                      'From the store, within seconds'
                    ) : (
                      <>
                        From the store, every 15 minutes
                        <span className="block text-xs text-muted-foreground">
                          Instant once this app has a public address
                        </span>
                      </>
                    )}
                  </Fact>
                  <Fact icon={<ShoppingBag />} label="Chat orders">
                    Sent to the store when confirmed
                  </Fact>
                </SettingsBox>
              </section>
              <section className="flex flex-col gap-2.5">
                <h3 className="text-[13px] font-semibold text-foreground">Connection</h3>
                <StoreForm current={connected} />
              </section>
            </div>
            <div className="lg:sticky lg:top-4 lg:border-s lg:ps-10">
              <ActivityFeed syncing={connected.syncing} action={<SyncButton syncing={connected.syncing} />} />
            </div>
          </div>
        ) : saved ? (
          <SavedOrNew source={saved} name="Shopify">
            <StoreForm
              replacing={
                source ? (source.kind === 'woocommerce' ? 'your WooCommerce store' : 'your Google Sheet') : null
              }
            />
          </SavedOrNew>
        ) : (
          <StoreForm
            replacing={source ? (source.kind === 'woocommerce' ? 'your WooCommerce store' : 'your Google Sheet') : null}
          />
        ))}
    </div>
  )
}

/** Where the keys come from, kept out of the way until asked. */
function KeysHelp() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <CircleHelp className="size-3.5" />
          How do I get these?
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-80 flex-col gap-3 text-[13px]">
        <ol className="flex list-decimal flex-col gap-1.5 ps-4 text-muted-foreground marker:text-faint-foreground">
          <li>
            In Shopify’s <span className="text-foreground">Dev Dashboard</span>, signed in as the store owner:{' '}
            <span className="text-foreground">Create app</span>
          </li>
          <li>
            Scopes: paste the list below, then <span className="text-foreground">Release</span>
          </li>
          <li>
            On <span className="text-foreground">Overview</span>: <span className="text-foreground">Test app</span> to
            install it on your store, then copy the client ID and secret
          </li>
        </ol>
        <code className="rounded-md bg-muted px-2 py-1.5 font-mono text-[11px] break-all text-foreground select-all">
          {SCOPES}
        </code>
        <Button asChild size="sm" variant="outline" className="self-start">
          <a href="https://dev.shopify.com/dashboard" target="_blank" rel="noreferrer">
            Open Dev Dashboard
            <ExternalLink data-icon="inline-end" />
          </a>
        </Button>
      </PopoverContent>
    </Popover>
  )
}

/** The store's address and app keys: check what it holds, then connect (or change the keys). */
function StoreForm({
  current,
  replacing,
  onConnected,
}: {
  current?: CatalogSourceItem
  replacing?: string | null
  /** After a new store connects (onboarding closes its dialog). */
  onConnected?: () => void
}) {
  const queryClient = useQueryClient()
  const savedToken = current?.keyHint?.startsWith('shp') ?? false
  const [domain, setDomain] = useState(current?.spreadsheetId ?? '')
  // Older stores have a custom app's Admin API token instead of a client ID and secret.
  const [useToken, setUseToken] = useState(savedToken)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [token, setToken] = useState('')
  // Editing a connected store: saved keys stay masked until Edit fills them in.
  const [editing, setEditing] = useState<{ key?: boolean; secret?: boolean }>({})
  const [preview, setPreview] = useState<SheetPreview | null>(null)
  const body = useToken
    ? { domain, clientId: '', clientSecret: '', token }
    : { domain, clientId, clientSecret, token: '' }
  const parsed = shopifyConnectBody.safeParse(body)
  const check = useMutation({ mutationFn: () => previewShopifyStore(body), onSuccess: setPreview })
  const replace = useReplaceConfirm('Shopify')
  const save = useMutation({
    mutationFn: () => connectShopifyStore(body),
    onSuccess: (next) => {
      queryClient.setQueryData(catalogSourceQuery.queryKey, next)
      void queryClient.invalidateQueries({ queryKey: catalogRunsQuery.queryKey })
      toast.success(current ? 'Keys changed · syncing' : 'Store connected · syncing your products')
      if (!current) onConnected?.()
      reset()
    },
  })
  const error = check.error ?? save.error
  const keysChanged = Boolean(editing.key || editing.secret) || useToken !== savedToken
  const dirty = !current || domain.trim() !== (current.spreadsheetId ?? '') || keysChanged
  const keysReady = useToken ? Boolean(token) : Boolean(clientId && clientSecret)
  function reset() {
    setDomain(current?.spreadsheetId ?? '')
    setUseToken(savedToken)
    setClientId('')
    setClientSecret('')
    setToken('')
    setEditing({})
    setPreview(null)
    check.reset()
  }
  const issue = (field: 'domain' | 'token') =>
    body[field] && !parsed.success ? parsed.error.issues.find((i) => i.path[0] === field)?.message : undefined
  // A saved key shows masked (with show and edit) until it's being changed.
  const masked = (part: 'key' | 'secret') => current && !editing[part] && useToken === savedToken

  return (
    <div className="flex max-w-xl flex-col gap-4">
      {replace.dialog}
      {replacing && (
        <p className="flex gap-1.5 text-warning-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          Connecting replaces {replacing}.
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="shopify-domain">Store address</Label>
        <Input
          id="shopify-domain"
          placeholder="your-shop.myshopify.com"
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
        />
        {issue('domain') && <span className="text-xs text-destructive">{issue('domain')}</span>}
      </div>
      <div className="flex flex-col gap-2">
        {useToken ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="shopify-token">Admin API token</Label>
            {masked('key') ? (
              <SecretValue
                secret={{ name: 'store.key' }}
                hint={current?.keyHint?.slice(-4)}
                label="Admin API token"
                onEdit={(v) => {
                  setToken(v)
                  setEditing({ key: true })
                }}
              />
            ) : (
              <PasswordInput
                id="shopify-token"
                placeholder="shpat_…"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                autoComplete="off"
                className="font-mono text-[12px]"
              />
            )}
            {issue('token') && <span className="text-xs text-destructive">{issue('token')}</span>}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="shopify-id">Client ID</Label>
              {masked('key') ? (
                <SecretValue
                  secret={{ name: 'store.key' }}
                  hint={current?.keyHint?.slice(-4)}
                  label="client ID"
                  onEdit={(v) => {
                    setClientId(v)
                    setEditing((e) => ({ ...e, key: true }))
                  }}
                />
              ) : (
                <PasswordInput
                  id="shopify-id"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  autoComplete="off"
                  className="font-mono text-[12px]"
                />
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="shopify-secret">Client secret</Label>
              {masked('secret') ? (
                <SecretValue
                  secret={{ name: 'store.secret' }}
                  label="client secret"
                  onEdit={(v) => {
                    setClientSecret(v)
                    setEditing((e) => ({ ...e, secret: true }))
                  }}
                />
              ) : (
                <PasswordInput
                  id="shopify-secret"
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                  autoComplete="off"
                  className="font-mono text-[12px]"
                />
              )}
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {!useToken && <KeysHelp />}
          <button
            type="button"
            onClick={() => setUseToken((t) => !t)}
            className="w-fit text-xs text-muted-foreground hover:text-foreground"
          >
            {useToken ? 'Use a client ID and secret instead' : 'Have an Admin API token (shpat_)?'}
          </button>
        </div>
      </div>
      {error && <p className="text-destructive">{error.message}</p>}
      <div className="flex gap-2">
        <Button
          variant={preview ? 'outline' : 'default'}
          disabled={
            !dirty || !parsed.success || ((!current || keysChanged) && !keysReady && !masked('key')) || check.isPending
          }
          onClick={() => check.mutate()}
        >
          {check.isPending && <Spinner data-icon="inline-start" />}
          Check store
        </Button>
        {current && (
          <Button variant="ghost" disabled={!dirty} onClick={reset}>
            Cancel
          </Button>
        )}
      </div>
      {preview && (
        <Preview
          data={preview}
          busy={false}
          onTab={() => undefined}
          action={
            <Button
              disabled={save.isPending || preview.products === 0}
              onClick={() => replace.confirm(() => save.mutate())}
            >
              {save.isPending && <Spinner data-icon="inline-start" />}
              {current ? 'Use these keys' : 'Connect store'}
            </Button>
          }
        />
      )}
    </div>
  )
}

export { StoreForm as ShopifyStoreForm }
