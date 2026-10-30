import { type CatalogSourceItem, type RevealedKeys, type SheetPreview, wooConnectBody } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  ArrowLeft,
  CircleHelp,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  MoreHorizontal,
  Package,
  RefreshCw,
  ShoppingBag,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import wooLogo from '@/assets/brands/woocommerce.svg'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/password-input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import {
  catalogRunsQuery,
  catalogSourceQuery,
  connectWooStore,
  disconnectSheet,
  previewWooStore,
  productsQuery,
  revealStoreKeys,
  syncSheet,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { SettingsBox } from '../components/content-section'
import { ActivityFeed, SourceStats } from './activity-feed'
import { Preview, sheetStatus } from './sheet-page'

function Title() {
  return (
    <h2 className="flex items-center gap-2 text-base font-semibold tracking-[-0.01em] text-foreground md:text-[17px]">
      <img src={wooLogo} alt="" className="h-5" />
      WooCommerce
    </h2>
  )
}

/** Settings → Connectors → WooCommerce: the store products sync from, and where confirmed chat orders go. */
export function WooCommercePage() {
  const { data, isPending } = useQuery(catalogSourceQuery)
  const source = data?.source
  const connected = source?.kind === 'woocommerce' ? source : null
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
          <Header source={connected} />
        ) : (
          <>
            <Title />
            <p className="text-pretty text-muted-foreground">
              Sell what’s in your WordPress shop. Products and stock stay in sync; confirmed chat orders go to the
              store.
            </p>
          </>
        )}
      </div>
      {!isPending &&
        (connected ? (
          <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)] lg:gap-10">
            <div className="flex flex-col gap-7">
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
                <KeysRow source={connected} />
              </section>
            </div>
            <div className="lg:sticky lg:top-4 lg:border-s lg:ps-10">
              <ActivityFeed syncing={connected.syncing} action={<SyncButton syncing={connected.syncing} />} />
            </div>
          </div>
        ) : (
          <StoreForm replacing={source ? 'your Google Sheet' : null} />
        ))}
    </div>
  )
}

/** Sync everything now; changes already arrive on their own when the store can reach this app. */
function SyncButton({ syncing }: { syncing: boolean }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const sync = useMutation({
    mutationFn: syncSheet,
    onSuccess: (next) => {
      queryClient.setQueryData(catalogSourceQuery.queryKey, next)
      void queryClient.invalidateQueries({ queryKey: ['catalog-source', 'activity'] })
    },
    onError: (err) => toast.error(err.message),
  })
  if (!canEdit) return null
  return (
    <Button size="sm" variant="ghost" disabled={syncing || sync.isPending} onClick={() => sync.mutate()}>
      <RefreshCw data-icon="inline-start" className={cn(syncing && 'animate-spin')} />
      Sync now
    </Button>
  )
}

function Fact({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <span className="text-muted-foreground [&_svg]:size-4">{icon}</span>
      <span className="w-32 shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 text-foreground">{children}</span>
    </div>
  )
}

function Header({ source: s }: { source: CatalogSourceItem }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const canEdit = useAbility().can('update', 'Workspace')
  const [confirm, setConfirm] = useState(false)
  const _sync = useMutation({
    mutationFn: syncSheet,
    onSuccess: (next) => queryClient.setQueryData(catalogSourceQuery.queryKey, next),
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: disconnectSheet,
    onSuccess: () => {
      toast.success('Store disconnected · products stay and can be edited here')
      void queryClient.invalidateQueries({ queryKey: catalogSourceQuery.queryKey })
      void queryClient.invalidateQueries({ queryKey: productsQuery.queryKey })
      void navigate({ to: '/settings/connectors' })
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
          <Title />
          <p className="flex items-center gap-1.5 truncate text-muted-foreground">
            {s.syncing && <Spinner className="size-3.5" />}
            {sheetStatus(s)} · {s.title}
          </p>
        </div>
        {s.editUrl && (
          <Button asChild variant="outline" size="sm">
            <a href={s.editUrl} target="_blank" rel="noreferrer">
              Open store
              <ExternalLink data-icon="inline-end" />
            </a>
          </Button>
        )}
        {canEdit && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label="More">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem variant="destructive" onClick={() => setConfirm(true)}>
                <Trash2 />
                Disconnect store
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {s.lastError && !s.syncing && (
        <div className="flex gap-2 rounded-[10px] bg-destructive/8 px-3 py-2.5 text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <span className="text-pretty">{s.lastError}</span>
        </div>
      )}
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect the store?</AlertDialogTitle>
            <AlertDialogDescription>
              Products stay as they are now and you edit them here again. The store stops syncing and chat orders stop
              going to it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction className={buttonVariants({ variant: 'destructive' })} onClick={() => remove.mutate()}>
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function storeKeysUrl(address: string) {
  try {
    const base = new URL(/^https?:\/\//.test(address.trim()) ? address.trim() : `https://${address.trim()}`)
    if (!base.hostname.includes('.')) return null
    return `${base.origin}/wp-admin/admin.php?page=wc-settings&tab=advanced&section=keys&create-key=1`
  } catch {
    return null
  }
}

/** Where the two keys come from, kept out of the way until asked. */
function KeysHelp({ address }: { address: string }) {
  const keysUrl = storeKeysUrl(address)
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
            In WordPress: <span className="text-foreground">WooCommerce → Settings → Advanced → REST API</span>
          </li>
          <li>
            <span className="text-foreground">Add key</span>, Permissions{' '}
            <span className="text-foreground">Read/Write</span>
          </li>
          <li>
            <span className="text-foreground">Generate API key</span>, then copy both here
          </li>
        </ol>
        {keysUrl ? (
          <Button asChild size="sm" variant="outline" className="self-start">
            <a href={keysUrl} target="_blank" rel="noreferrer">
              Open it in your store
              <ExternalLink data-icon="inline-end" />
            </a>
          </Button>
        ) : (
          <p className="text-xs text-faint-foreground">Type your store’s address to get a link to it.</p>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** How long revealed keys stay on screen. */
const REVEAL_MS = 30_000

/**
 * A connected store's keys: hidden, shown for 30 seconds after the owner types their password; Change opens the
 * form. The keys never come with the page and aren't kept anywhere in the browser.
 */
function KeysRow({ source }: { source: CatalogSourceItem }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const [editing, setEditing] = useState(false)
  const [asking, setAsking] = useState(false)
  const [password, setPassword] = useState('')
  const [keys, setKeys] = useState<RevealedKeys | null>(null)
  const reveal = useMutation({
    mutationFn: () => revealStoreKeys(password),
    onSuccess: (next) => {
      setKeys(next)
      setAsking(false)
      setPassword('')
      void queryClient.invalidateQueries({ queryKey: ['catalog-source', 'activity'] })
    },
  })
  useEffect(() => {
    if (!keys) return
    const timer = setTimeout(() => setKeys(null), REVEAL_MS)
    return () => clearTimeout(timer)
  }, [keys])

  if (editing) return <StoreForm current={source} onDone={() => setEditing(false)} />
  return (
    <>
      <SettingsBox className="divide-y">
        <KeyLine label="Consumer key" hidden={source.keyHint ?? '••••'} value={keys?.key} />
        <KeyLine label="Consumer secret" hidden="cs_••••••••••••" value={keys?.secret} />
        {canEdit && (
          <div className="flex items-center justify-end gap-2 px-4 py-2.5">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => (keys ? setKeys(null) : setAsking(true))}
              aria-label={keys ? 'Hide keys' : 'Show keys'}
            >
              {keys ? <EyeOff data-icon="inline-start" /> : <Eye data-icon="inline-start" />}
              {keys ? 'Hide' : 'Show'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              Change
            </Button>
          </div>
        )}
      </SettingsBox>
      <Dialog
        open={asking}
        onOpenChange={(open) => {
          if (open) return
          setAsking(false)
          setPassword('')
          reveal.reset()
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Confirm it’s you</DialogTitle>
            <DialogDescription>Type your password to see the store’s keys for 30 seconds.</DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (password) reveal.mutate()
            }}
          >
            <PasswordInput
              autoComplete="current-password"
              autoFocus
              aria-label="Password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {reveal.error && <p className="text-xs text-destructive">{reveal.error.message}</p>}
            <DialogFooter>
              <Button type="submit" disabled={!password || reveal.isPending}>
                {reveal.isPending && <Spinner data-icon="inline-start" />}
                Show keys
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

function KeyLine({ label, hidden, value }: { label: string; hidden: string; value?: string }) {
  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <span className="w-32 shrink-0 text-muted-foreground">{label}</span>
      <span
        className={cn(
          'min-w-0 flex-1 truncate font-mono text-[12px]',
          value ? 'text-foreground' : 'text-faint-foreground',
        )}
      >
        {value ?? hidden}
      </span>
      {value && (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Copy ${label.toLowerCase()}`}
          onClick={() => void navigator.clipboard.writeText(value).then(() => toast.success('Copied'))}
        >
          <Copy />
        </Button>
      )}
    </div>
  )
}

/** The store's address and REST keys: check what it holds, then connect (or change the keys). */
function StoreForm({
  current,
  replacing,
  onDone,
}: {
  current?: CatalogSourceItem
  replacing?: string | null
  onDone?: () => void
}) {
  const queryClient = useQueryClient()
  const [url, setUrl] = useState(current?.title ? `https://${current.title}` : '')
  const [key, setKey] = useState('')
  const [secret, setSecret] = useState('')
  const [preview, setPreview] = useState<SheetPreview | null>(null)
  const body = { url, key, secret }
  const parsed = wooConnectBody.safeParse(body)
  const check = useMutation({ mutationFn: () => previewWooStore(body), onSuccess: setPreview })
  const save = useMutation({
    mutationFn: () => connectWooStore(body),
    onSuccess: (next) => {
      queryClient.setQueryData(catalogSourceQuery.queryKey, next)
      void queryClient.invalidateQueries({ queryKey: catalogRunsQuery.queryKey })
      toast.success(current ? 'Keys changed · syncing' : 'Store connected · syncing your products')
      setPreview(null)
      setKey('')
      setSecret('')
      onDone?.()
    },
  })
  const error = check.error ?? save.error
  const issue = (field: 'url' | 'key' | 'secret') =>
    body[field] && !parsed.success ? parsed.error.issues.find((i) => i.path[0] === field)?.message : undefined

  return (
    <div className="flex max-w-xl flex-col gap-4">
      {replacing && (
        <p className="flex gap-1.5 text-warning-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          Connecting replaces {replacing}.
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="woo-url">Store address</Label>
        <Input id="woo-url" placeholder="https://yourshop.com" value={url} onChange={(e) => setUrl(e.target.value)} />
        {issue('url') && <span className="text-xs text-destructive">{issue('url')}</span>}
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="woo-key">Consumer key</Label>
            <PasswordInput
              id="woo-key"
              placeholder="ck_…"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              autoComplete="off"
              className="font-mono text-[12px]"
            />
            {issue('key') && <span className="text-xs text-destructive">{issue('key')}</span>}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="woo-secret">Consumer secret</Label>
            <PasswordInput
              id="woo-secret"
              placeholder="cs_…"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              autoComplete="off"
              className="font-mono text-[12px]"
            />
            {issue('secret') && <span className="text-xs text-destructive">{issue('secret')}</span>}
          </div>
        </div>
        <KeysHelp address={url} />
      </div>
      {error && <p className="text-destructive">{error.message}</p>}
      <div className="flex gap-2">
        <Button
          variant={preview ? 'outline' : 'default'}
          disabled={!parsed.success || check.isPending}
          onClick={() => check.mutate()}
        >
          {check.isPending && <Spinner data-icon="inline-start" />}
          Check store
        </Button>
        {onDone && (
          <Button variant="ghost" onClick={onDone}>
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
            <Button disabled={save.isPending || preview.products === 0} onClick={() => save.mutate()}>
              {save.isPending && <Spinner data-icon="inline-start" />}
              {current ? 'Use these keys' : 'Connect store'}
            </Button>
          }
        />
      )}
    </div>
  )
}
