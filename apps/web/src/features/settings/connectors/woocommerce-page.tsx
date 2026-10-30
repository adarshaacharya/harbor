import { type CatalogSourceItem, type SheetPreview, wooConnectBody } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { ArrowLeft, ExternalLink, MoreHorizontal, RefreshCw, Trash2, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
  syncSheet,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { SettingsBox } from '../components/content-section'
import { Preview, Runs, sheetStatus } from './sheet-page'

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
              Sell what’s in your WordPress shop. Products sync in every 15 minutes, and confirmed chat orders go to the
              store.
            </p>
          </>
        )}
      </div>
      {!isPending &&
        (connected ? (
          <>
            <SettingsBox className="flex flex-col gap-1 px-4 py-3 text-muted-foreground">
              <span>
                <span className="font-medium text-foreground">Products</span> come from the store; change them there.
                {connected.instantUpdates
                  ? ' Changes show up here within seconds.'
                  : ' Changes show up here within 15 minutes.'}
              </span>
              <span>
                <span className="font-medium text-foreground">Confirmed chat orders</span> are created in the store as
                “processing”; marking one shipped or cancelled here updates it there.
              </span>
            </SettingsBox>
            <Runs syncing={connected.syncing} />
            <section className="flex flex-col gap-2.5">
              <h3 className="text-[13px] font-semibold text-foreground">Connection</h3>
              <StoreForm current={connected} />
            </section>
          </>
        ) : (
          <StoreForm replacing={source ? 'your Google Sheet' : null} />
        ))}
    </div>
  )
}

function Header({ source: s }: { source: CatalogSourceItem }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const canEdit = useAbility().can('update', 'Workspace')
  const [confirm, setConfirm] = useState(false)
  const sync = useMutation({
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
          <Button size="sm" disabled={s.syncing || sync.isPending} onClick={() => sync.mutate()}>
            <RefreshCw data-icon="inline-start" className={cn(s.syncing && 'animate-spin')} />
            Sync now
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

/** The store's address and REST keys: check what it holds, then connect (or change the keys). */
function StoreForm({ current, replacing }: { current?: CatalogSourceItem; replacing?: string | null }) {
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
    },
  })
  const error = check.error ?? save.error
  const issue = (field: 'url' | 'key' | 'secret') =>
    body[field] && !parsed.success ? parsed.error.issues.find((i) => i.path[0] === field)?.message : undefined

  return (
    <div className="flex max-w-xl flex-col gap-4">
      {!current && (
        <p className="text-muted-foreground">
          In WordPress, open WooCommerce → Settings → Advanced → REST API, choose Add key with Read/Write access, and
          paste the two keys here.
        </p>
      )}
      {replacing && (
        <p className="flex gap-1.5 text-warning-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          Connecting replaces {replacing}: products then come from the store.
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="woo-url">Store address</Label>
        <Input id="woo-url" placeholder="https://yourshop.com" value={url} onChange={(e) => setUrl(e.target.value)} />
        {issue('url') && <span className="text-xs text-destructive">{issue('url')}</span>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="woo-key">Consumer key</Label>
          <Input
            id="woo-key"
            placeholder={current ? 'Saved · paste to change' : 'ck_…'}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            autoComplete="off"
          />
          {issue('key') && <span className="text-xs text-destructive">{issue('key')}</span>}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="woo-secret">Consumer secret</Label>
          <Input
            id="woo-secret"
            type="password"
            placeholder={current ? 'Saved · paste to change' : 'cs_…'}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            autoComplete="off"
          />
          {issue('secret') && <span className="text-xs text-destructive">{issue('secret')}</span>}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Kept encrypted. They’re never shown again.</p>
      {error && <p className="text-destructive">{error.message}</p>}
      <div>
        <Button
          variant={preview ? 'outline' : 'default'}
          disabled={!parsed.success || check.isPending}
          onClick={() => check.mutate()}
        >
          {check.isPending && <Spinner data-icon="inline-start" />}
          Check store
        </Button>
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
