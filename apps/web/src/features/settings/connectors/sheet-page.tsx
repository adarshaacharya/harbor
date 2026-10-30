import {
  type CatalogSourceItem,
  type CatalogSyncRun,
  formatMoney,
  parseCsv,
  type SheetPreview,
  sheetLinkBody,
} from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict } from 'date-fns'
import {
  ArrowLeft,
  ChevronRight,
  Download,
  ExternalLink,
  MoreHorizontal,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import sheetsLogo from '@/assets/brands/google-sheets.svg'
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
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { downloadTemplate, TEMPLATE_CSV } from '@/features/onboarding/spreadsheet'
import { useAbility } from '@/hooks/use-ability'
import {
  catalogRunsQuery,
  catalogSourceQuery,
  changeCatalogSettings,
  connectSheetLink,
  disconnectSheet,
  GOOGLE_CONNECT_URL,
  googlePickerConfig,
  pickGoogleSheet,
  previewGoogleSheet,
  previewSheetLink,
  productsQuery,
  syncSheet,
  workspaceQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { SettingsBox } from '../components/content-section'
import { pickSpreadsheet } from './google-picker'

/** "142 products · synced 3 min ago", or what it's doing now. */
/** Where synced products come from, as the owner calls it. */
export const sourceWord = (s?: Pick<CatalogSourceItem, 'kind'> | null) =>
  s?.kind === 'woocommerce' ? 'store' : 'sheet'

export function sheetStatus(s: CatalogSourceItem) {
  if (!s.spreadsheetId) return 'Pick a sheet to finish'
  if (s.syncing) return 'Syncing…'
  const count = `${s.products} ${s.products === 1 ? 'product' : 'products'}`
  if (!s.lastSyncAt) return count
  return `${count} · synced ${formatDistanceToNowStrict(new Date(s.lastSyncAt), { addSuffix: true })}`
}

function Title() {
  return (
    <h2 className="flex items-center gap-2 text-base font-semibold tracking-[-0.01em] text-foreground md:text-[17px]">
      <img src={sheetsLogo} alt="" className="h-5" />
      Google Sheets
    </h2>
  )
}

/** Settings → Connectors → Google Sheets: the sheet the shop's products come from, and where orders go. */
export function SheetPage() {
  const { data, isPending } = useQuery(catalogSourceQuery)
  // A connected store has its own page; here it only means connecting a sheet replaces it.
  const store = data?.source?.kind === 'woocommerce'
  const source = store ? null : data?.source
  // Google sends the owner back with ?error= when connecting didn't work.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const error = params.get('error')
    if (error) {
      toast.error(error)
      window.history.replaceState(null, '', window.location.pathname)
    }
  }, [])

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
        ) : source ? (
          <Header source={source} googleReady={Boolean(data?.googleReady)} />
        ) : (
          <>
            <Title />
            <p className="text-pretty text-muted-foreground">
              Sell from the sheet you already keep. Products sync in every 15 minutes.
            </p>
          </>
        )}
      </div>
      {!isPending &&
        (!source ? (
          <>
            {store && (
              <p className="flex gap-1.5 text-warning-foreground">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                Connecting a sheet replaces your WooCommerce store: products then come from the sheet.
              </p>
            )}
            <Connect ready={Boolean(data?.googleReady)} />
          </>
        ) : source.spreadsheetId ? (
          <Connected source={source} googleReady={Boolean(data?.googleReady)} />
        ) : (
          <section className="flex flex-col gap-2.5">
            <h3 className="text-[13px] font-semibold text-foreground">Choose your products sheet</h3>
            <SheetPicker />
          </section>
        ))}
    </div>
  )
}

function Connect({ ready }: { ready: boolean }) {
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <section className="flex flex-col gap-2.5">
        <h3 className="text-[13px] font-semibold text-foreground">Paste your sheet’s link</h3>
        <LinkForm />
      </section>
      <section className="flex flex-col gap-2.5">
        <h3 className="text-[13px] font-semibold text-foreground">Or connect with Google</h3>
        <GoogleOffer ready={ready} />
      </section>
    </div>
  )
}

/** Connect with Google: what it adds over a pasted link, or why it can't be used yet on this install. */
function GoogleOffer({ ready }: { ready: boolean }) {
  return (
    <SettingsBox className="flex flex-col gap-3 px-4 py-3.5">
      <div className="flex flex-wrap items-start gap-3">
        <span className="flex min-w-0 flex-[1_1_260px] flex-col gap-1">
          <span className="font-medium text-foreground">Everything a link does, plus:</span>
          <ul className="flex flex-col gap-0.5 text-muted-foreground">
            <li>· Stock in the sheet goes down when you confirm an order</li>
            <li>· Every order is added to an “Orders” tab</li>
            <li>· The sheet stays private: you pick it, the app can’t see your other files</li>
          </ul>
        </span>
        {ready ? (
          <Button asChild variant="outline" size="sm">
            <a href={GOOGLE_CONNECT_URL}>Connect with Google</a>
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled>
            Connect with Google
          </Button>
        )}
      </div>
      {!ready && (
        <p className="flex gap-1.5 text-xs text-muted-foreground">
          <TriangleAlert className="mt-px size-3.5 shrink-0" />
          Not turned on for this app yet. Ask whoever set up the app to turn on Google; they’ll see it under Settings →
          System.
        </p>
      )}
    </SettingsBox>
  )
}

const TEMPLATE = parseCsv(TEMPLATE_CSV)

/** How the sheet should look: the template as a small table, the few rules, and a download. */
export function SheetFormat() {
  const [header = [], ...rows] = TEMPLATE
  return (
    <div className="flex flex-col gap-2.5 rounded-[10px] bg-sidebar p-3">
      <span className="font-medium text-foreground">How your sheet should look</span>
      <div className="overflow-x-auto rounded-lg border bg-background">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b text-muted-foreground">
              {header.map((h) => (
                <th key={h} className="px-2.5 py-1.5 text-start font-medium whitespace-nowrap">
                  {h}
                  {(h === 'name' || h === 'price') && <span className="text-destructive"> *</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.join()} className="border-b last:border-0">
                {r.map((cell, i) => (
                  <td
                    // biome-ignore lint/suspicious/noArrayIndexKey: fixed sample cells
                    key={i}
                    className="max-w-40 truncate px-2.5 py-1.5 whitespace-nowrap text-foreground"
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="flex list-disc flex-col gap-0.5 ps-4 text-xs text-muted-foreground">
        <li>Only name and price are needed. Columns can be in any order.</li>
        <li>The same name on several rows becomes one product with sizes.</li>
        <li>Other names work too: qty, rate, colour, image link.</li>
      </ul>
      <div>
        <Button size="sm" variant="outline" onClick={downloadTemplate}>
          <Download data-icon="inline-start" />
          Download template
        </Button>
        <span className="ms-2 text-xs text-muted-foreground">In Google Sheets: File → Import → Upload</span>
      </div>
    </div>
  )
}

/** Paste a link, see what it holds, then use it. Reads only; the sheet must be shared with anyone who has the link. */
function LinkForm({ onDone }: { onDone?: () => void }) {
  const queryClient = useQueryClient()
  const [url, setUrl] = useState('')
  const [preview, setPreview] = useState<{ url: string; data: SheetPreview } | null>(null)
  const parsed = sheetLinkBody.safeParse({ url })
  const check = useMutation({
    mutationFn: () => previewSheetLink(url.trim()),
    onSuccess: (data) => setPreview({ url: url.trim(), data }),
  })
  const save = useMutation({
    mutationFn: () => connectSheetLink(url.trim()),
    onSuccess: (next) => {
      queryClient.setQueryData(catalogSourceQuery.queryKey, next)
      void queryClient.invalidateQueries({ queryKey: catalogRunsQuery.queryKey })
      toast.success('Sheet connected · syncing your products')
      onDone?.()
    },
  })
  const shown = preview && preview.url === url.trim() ? preview.data : null
  const error = check.error ?? save.error

  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground">
        In Google Sheets, choose Share → Anyone with the link → Viewer, then copy the link.
      </p>
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault()
          if (parsed.success) check.mutate()
        }}
      >
        <Input
          autoFocus={Boolean(onDone)}
          placeholder="https://docs.google.com/spreadsheets/d/…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-label="Sheet link"
          className="flex-1"
        />
        <Button type="submit" variant={shown ? 'outline' : 'default'} disabled={!parsed.success || check.isPending}>
          {check.isPending && <Spinner data-icon="inline-start" />}
          Check sheet
        </Button>
        {onDone && (
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
      </form>
      {url.trim() && !parsed.success && <p className="text-xs text-destructive">{parsed.error.issues[0]?.message}</p>}
      {error && <p className="text-destructive">{error.message}</p>}
      {!shown && <SheetFormat />}
      {shown && (
        <Preview
          data={shown}
          busy={false}
          onTab={() => undefined}
          action={
            <Button disabled={save.isPending || shown.products === 0} onClick={() => save.mutate()}>
              {save.isPending && <Spinner data-icon="inline-start" />}
              Use this sheet
            </Button>
          }
        />
      )}
    </div>
  )
}

function Header({ source: s, googleReady }: { source: CatalogSourceItem; googleReady: boolean }) {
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
      toast.success('Sheet disconnected · products stay and can be edited here')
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
            {sheetStatus(s)}
            {s.account && <span className="max-sm:hidden"> · {s.account}</span>}
          </p>
        </div>
        {s.editUrl && (
          <Button asChild variant="outline" size="sm">
            <a href={s.editUrl} target="_blank" rel="noreferrer">
              Open sheet
              <ExternalLink data-icon="inline-end" />
            </a>
          </Button>
        )}
        {canEdit && s.spreadsheetId && (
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
              {(s.kind === 'google_sheets' || googleReady) && (
                <DropdownMenuItem asChild>
                  <a href={GOOGLE_CONNECT_URL}>
                    <RefreshCw />
                    {s.kind === 'google_sheets' ? 'Use another Google account' : 'Connect with Google instead'}
                  </a>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant="destructive" onClick={() => setConfirm(true)}>
                <Trash2 />
                Disconnect sheet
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
            <AlertDialogTitle>Disconnect the sheet?</AlertDialogTitle>
            <AlertDialogDescription>
              Products stay as they are now and you edit them here again. The sheet stops syncing and orders stop going
              to it.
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

function Connected({ source, googleReady }: { source: CatalogSourceItem; googleReady: boolean }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const [changing, setChanging] = useState(false)
  const settings = useMutation({
    mutationFn: changeCatalogSettings,
    onSuccess: (next) => queryClient.setQueryData(catalogSourceQuery.queryKey, next),
    onError: (err) => toast.error(err.message),
  })
  return (
    <>
      <section className="flex flex-col gap-2.5">
        <h3 className="text-[13px] font-semibold text-foreground">Sheet</h3>
        {changing ? (
          source.kind === 'sheet_link' ? (
            <LinkForm onDone={() => setChanging(false)} />
          ) : (
            <SheetPicker onDone={() => setChanging(false)} />
          )
        ) : source.kind === 'sheet_link' ? (
          <SettingsBox className="flex items-center gap-3 px-4 py-3">
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate font-medium text-foreground">{source.title}</span>
              <span className="truncate text-xs text-muted-foreground">
                From a shared link · reads only, so stock and orders stay here
              </span>
            </span>
            {canEdit && (
              <Button size="sm" variant="ghost" onClick={() => setChanging(true)}>
                Change link
              </Button>
            )}
          </SettingsBox>
        ) : (
          <SettingsBox className="divide-y">
            <div className="flex items-center gap-3 px-4 py-3">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate font-medium text-foreground">{source.title}</span>
                <span className="truncate text-xs text-muted-foreground">Products from the “{source.tab}” tab</span>
              </span>
              {canEdit && (
                <Button size="sm" variant="ghost" onClick={() => setChanging(true)}>
                  Change
                </Button>
              )}
            </div>
            <div className="flex items-center gap-4 px-4 py-3">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-medium text-foreground">Add orders to the sheet</span>
                <span className="text-xs text-muted-foreground">
                  Each order gets a row in an “Orders” tab, kept up to date.
                </span>
              </span>
              <Switch
                checked={source.writeOrders}
                disabled={!canEdit || settings.isPending}
                onCheckedChange={(writeOrders) => settings.mutate({ writeOrders })}
                aria-label="Add orders to the sheet"
              />
            </div>
            <p className="px-4 py-3 text-xs text-muted-foreground">
              Confirming an order takes its items off the sheet’s stock; cancelling puts them back.
            </p>
          </SettingsBox>
        )}
      </section>
      {source.kind === 'sheet_link' && canEdit && <GoogleOffer ready={googleReady} />}
      <Runs syncing={source.syncing} />
    </>
  )
}

/** Google's picker, then a preview of what the sheet holds, then use it. */
function SheetPicker({ onDone }: { onDone?: () => void }) {
  const queryClient = useQueryClient()
  const [picked, setPicked] = useState<{ id: string; tab?: string; preview: SheetPreview } | null>(null)
  const open = useMutation({
    mutationFn: async () => {
      const file = await pickSpreadsheet(await googlePickerConfig())
      if (!file) return null
      return { id: file.id, preview: await previewGoogleSheet({ spreadsheetId: file.id }) }
    },
    onSuccess: (next) => next && setPicked(next),
  })
  const tab = useMutation({
    mutationFn: async (name: string) => {
      if (!picked) return null
      return { id: picked.id, tab: name, preview: await previewGoogleSheet({ spreadsheetId: picked.id, tab: name }) }
    },
    onSuccess: (next) => next && setPicked(next),
  })
  const save = useMutation({
    mutationFn: () => pickGoogleSheet({ spreadsheetId: picked?.id ?? '', tab: picked?.preview.tab }),
    onSuccess: (next) => {
      queryClient.setQueryData(catalogSourceQuery.queryKey, next)
      void queryClient.invalidateQueries({ queryKey: catalogRunsQuery.queryKey })
      toast.success('Sheet connected · syncing your products')
      onDone?.()
    },
  })
  const error = open.error ?? tab.error ?? save.error

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <div className="flex gap-2">
        <Button variant={picked ? 'outline' : 'default'} disabled={open.isPending} onClick={() => open.mutate()}>
          {open.isPending && <Spinner data-icon="inline-start" />}
          {picked ? 'Pick another sheet' : 'Choose sheet'}
        </Button>
        {onDone && (
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
      </div>
      {error && <p className="text-destructive">{error.message}</p>}
      {!picked && <SheetFormat />}
      {picked && (
        <Preview
          data={picked.preview}
          onTab={(name) => tab.mutate(name)}
          busy={tab.isPending}
          action={
            <Button disabled={save.isPending || picked.preview.products === 0} onClick={() => save.mutate()}>
              {save.isPending && <Spinner data-icon="inline-start" />}
              Use this sheet
            </Button>
          }
        />
      )}
    </div>
  )
}

const COLUMN_NAMES: Record<SheetPreview['found'][number], string> = {
  name: 'name',
  variant: 'size',
  price: 'price',
  stock: 'stock',
  sku: 'SKU',
  description: 'description',
  category: 'category',
  photo: 'photos',
}

export function Preview({
  data,
  action,
  onTab,
  busy,
}: {
  data: SheetPreview
  action: React.ReactNode
  onTab: (tab: string) => void
  busy: boolean
}) {
  const { data: workspace } = useQuery(workspaceQuery)
  const currency = workspace?.currency ?? 'USD'
  return (
    <div className={cn('flex flex-col gap-3', busy && 'opacity-60')}>
      <div className="flex flex-col gap-0.5">
        <span className="font-medium text-foreground">
          {data.title}: {data.products} {data.products === 1 ? 'product' : 'products'}, {data.variants}{' '}
          {data.variants === 1 ? 'variant' : 'variants'}
        </span>
        {data.found.length > 0 && (
          <span className="text-xs text-muted-foreground">
            Reads {data.found.map((c) => COLUMN_NAMES[c]).join(', ')}
            {data.skipped.length > 0 &&
              ` · skips ${data.skipped.length} ${data.skipped.length === 1 ? 'row' : 'rows'} (${data.skipped
                .slice(0, 3)
                .map((s) => `row ${s.row}: ${s.reason.toLowerCase()}`)
                .join(', ')}${data.skipped.length > 3 ? ', …' : ''})`}
          </span>
        )}
      </div>
      {data.tabs.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">Tab</span>
          {data.tabs.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={t === data.tab}
              disabled={busy}
              onClick={() => t !== data.tab && onTab(t)}
              className={cn(
                'rounded-md border px-2 py-0.5',
                t === data.tab ? 'border-foreground/30 bg-muted text-foreground' : 'text-muted-foreground',
              )}
            >
              {t}
            </button>
          ))}
        </div>
      )}
      {data.error && <p className="text-warning-foreground">{data.error}</p>}
      {data.sample.length > 0 && (
        <SettingsBox className="divide-y">
          {data.sample.map((p) => {
            const prices = p.variants.map((v) => v.price)
            const stock = p.variants.reduce((n, v) => n + v.stock, 0)
            return (
              <div key={p.name} className="flex items-center gap-3 px-4 py-2.5">
                <span className="min-w-0 flex-1 truncate text-foreground">
                  {p.name}
                  {p.variants.length > 1 && (
                    <span className="text-muted-foreground"> · {p.variants.map((v) => v.label).join(', ')}</span>
                  )}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {formatMoney(Math.min(...prices), currency)} · {stock} in stock
                </span>
              </div>
            )
          })}
          {data.products > data.sample.length && (
            <div className="px-4 py-2.5 text-xs text-muted-foreground">
              and {data.products - data.sample.length} more
            </div>
          )}
        </SettingsBox>
      )}
      <p className="text-xs text-muted-foreground">
        After this, you change products in the sheet. Products here with the same name are linked, not added twice.
      </p>
      <div>{action}</div>
    </div>
  )
}

/** What a sync changed, in a few words. */
function runSummary(r: CatalogSyncRun) {
  if (r.status === 'running') return 'Syncing…'
  if (r.status === 'failed') return r.error ?? 'Failed'
  const c = r.counts
  const parts = [
    c.added && `${c.added} added`,
    c.updated && `${c.updated} updated`,
    c.hidden && `${c.hidden} hidden`,
    c.photos && `${c.photos} ${c.photos === 1 ? 'photo' : 'photos'}`,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'No changes'
}

export function Runs({ syncing }: { syncing: boolean }) {
  const { data: runs = [] } = useQuery({ ...catalogRunsQuery, refetchInterval: syncing ? 2000 : false })
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-[13px] font-semibold text-foreground">Recent syncs</h3>
      {runs.length === 0 ? (
        <p className="text-muted-foreground">The first sync starts in a moment.</p>
      ) : (
        <SettingsBox className="divide-y">
          {runs.map((r) => (
            <RunRow key={r.id} run={r} />
          ))}
        </SettingsBox>
      )}
    </section>
  )
}

function RunRow({ run: r }: { run: CatalogSyncRun }) {
  const line = (
    <>
      <span
        className={cn(
          'size-1.5 shrink-0 rounded-full',
          r.status === 'ok' ? 'bg-success' : r.status === 'failed' ? 'bg-destructive' : 'bg-faint-foreground',
        )}
      />
      <span className={cn('min-w-0 flex-1 truncate text-foreground', r.status === 'failed' && 'text-destructive')}>
        {runSummary(r)}
        {r.problems.length > 0 && (
          <span className="text-muted-foreground">
            {' '}
            · {r.problems.length} {r.problems.length === 1 ? 'note' : 'notes'}
          </span>
        )}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {r.trigger === 'manual' ? 'Sync now · ' : ''}
        {format(new Date(r.startedAt), 'd MMM, HH:mm')}
      </span>
    </>
  )
  if (r.problems.length === 0) return <div className="flex items-center gap-3 px-4 py-2.5">{line}</div>
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-accent/60">
        {line}
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="flex flex-col gap-1 px-4 pb-3 ps-[34px] text-xs text-muted-foreground">
          {r.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}
