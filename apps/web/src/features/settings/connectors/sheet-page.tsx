import { type CatalogSourceItem, formatMoney, parseCsv, type SheetPreview, sheetLinkBody } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import {
  ArrowLeft,
  CircleHelp,
  Download,
  ExternalLink,
  Link2,
  MoreHorizontal,
  RefreshCw,
  Table2,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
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
import { useReplaceConfirm } from './replace-confirm'
import { SavedOrNew } from './saved-source'
import { Runs } from './sync-history'

/** Where synced products come from, as the owner calls it. */
export const sourceWord = (s?: Pick<CatalogSourceItem, 'kind'> | null) =>
  s?.kind === 'woocommerce' || s?.kind === 'shopify' ? 'store' : 'sheet'

const syncedAgo = (at: string) => `synced ${formatDistanceToNowStrict(new Date(at), { addSuffix: true })}`

/** "synced 3 min ago", or what it's doing now. */
export function syncStatus(s: CatalogSourceItem) {
  if (!s.spreadsheetId) return 'Pick a sheet to finish'
  if (s.syncing) return 'Syncing…'
  return s.lastSyncAt ? syncedAgo(s.lastSyncAt) : 'not synced yet'
}

/** "142 for sale · synced 3 min ago": this source's products the AI can sell (hidden ones aren't counted). */
export function sheetStatus(s: CatalogSourceItem) {
  if (!s.spreadsheetId || s.syncing) return syncStatus(s)
  const count = `${s.products.toLocaleString('en')} for sale`
  return s.lastSyncAt ? `${count} · ${syncedAgo(s.lastSyncAt)}` : count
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
  const store = data?.source?.kind === 'woocommerce' || data?.source?.kind === 'shopify'
  const source = store ? null : data?.source
  // A sheet saved from before (switched off when a store took over), or Google signed in with no sheet picked yet.
  const saved = data?.saved.find((s) => s.kind === 'google_sheets' || s.kind === 'sheet_link')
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
            <p className="text-pretty text-muted-foreground">Sell from the sheet you already keep.</p>
          </>
        )}
      </div>
      {!isPending &&
        (!source && saved && !saved.spreadsheetId ? (
          <section className="flex flex-col gap-2.5">
            <h3 className="text-[13px] font-semibold text-foreground">Choose your products sheet</h3>
            <SheetPicker />
          </section>
        ) : !source && saved ? (
          <SavedOrNew source={saved} name="a sheet">
            <Connect ready={Boolean(data?.googleReady)} />
          </SavedOrNew>
        ) : !source ? (
          <>
            {store && (
              <p className="flex gap-1.5 text-warning-foreground">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                Connecting a sheet replaces your online store.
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

/** Two ways in, side by side; only the chosen one's form shows. */
function Connect({ ready }: { ready: boolean }) {
  const [way, setWay] = useState<'link' | 'google'>('link')
  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <WayCard
          active={way === 'link'}
          onPick={() => setWay('link')}
          icon={<Link2 />}
          title="Paste a link"
          hint="Reads your products"
        />
        <WayCard
          active={way === 'google'}
          onPick={() => setWay('google')}
          icon={<img src={sheetsLogo} alt="" className="h-4" />}
          title="Sign in with Google"
          hint="Also updates stock and adds orders"
          badge={ready ? undefined : 'Not set up'}
        />
      </div>
      {way === 'link' ? <LinkForm /> : <GoogleOffer ready={ready} />}
    </div>
  )
}

function WayCard(props: {
  active: boolean
  onPick: () => void
  icon: React.ReactNode
  title: string
  hint: string
  badge?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={props.active}
      onClick={props.onPick}
      className={cn(
        'flex items-start gap-3 rounded-[12px] border px-4 py-3 text-start transition-colors hover:bg-accent/40',
        props.active && 'border-primary/50 bg-primary/4 ring-1 ring-primary/20',
      )}
    >
      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border bg-background text-muted-foreground [&_svg]:size-4">
        {props.icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2 font-medium text-foreground">
          {props.title}
          {props.badge && (
            <span className="rounded-full bg-muted px-1.5 py-px text-[11px] font-normal text-muted-foreground">
              {props.badge}
            </span>
          )}
        </span>
        <span className="text-xs text-muted-foreground">{props.hint}</span>
      </span>
    </button>
  )
}

/** Sign in with Google, or what to ask for when this install hasn't turned it on. */
function GoogleOffer({ ready }: { ready: boolean }) {
  if (!ready) {
    return (
      <p className="text-muted-foreground">
        Ask whoever runs this app to turn on Google in <span className="text-foreground">Settings → System</span>.
      </p>
    )
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <Button asChild>
        <a href={GOOGLE_CONNECT_URL}>
          <img src={sheetsLogo} alt="" data-icon="inline-start" className="h-4" />
          Connect with Google
        </a>
      </Button>
      <p className="text-xs text-muted-foreground">You pick the sheet; the app can’t see your other files.</p>
    </div>
  )
}

/** Small help links under the link field: how to share the sheet, and what it should look like. */
function SheetHelp() {
  return (
    <div className="flex flex-wrap items-center gap-4 text-xs">
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className="flex items-center gap-1 text-muted-foreground hover:text-foreground">
            <CircleHelp className="size-3.5" />
            How to share
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 text-[13px]">
          <ol className="flex list-decimal flex-col gap-1.5 ps-4 text-muted-foreground marker:text-faint-foreground">
            <li>
              In Google Sheets, press <span className="text-foreground">Share</span>
            </li>
            <li>
              Set it to <span className="text-foreground">Anyone with the link · Viewer</span>
            </li>
            <li>
              <span className="text-foreground">Copy link</span> and paste it here
            </li>
          </ol>
        </PopoverContent>
      </Popover>
      <Dialog>
        <DialogTrigger asChild>
          <button type="button" className="flex items-center gap-1 text-muted-foreground hover:text-foreground">
            <Table2 className="size-3.5" />
            Sheet format
          </button>
        </DialogTrigger>
        <DialogContent className="text-[13px] sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>How your sheet should look</DialogTitle>
            <DialogDescription>Only name and price are needed. Columns can be in any order.</DialogDescription>
          </DialogHeader>
          <SheetFormat />
        </DialogContent>
      </Dialog>
    </div>
  )
}

const TEMPLATE = parseCsv(TEMPLATE_CSV)

/** How the sheet should look: the template as a small table, the few rules, and a download. */
export function SheetFormat() {
  const [header = [], ...rows] = TEMPLATE
  return (
    <div className="flex flex-col gap-3">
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
  const replace = useReplaceConfirm('a sheet')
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
      {replace.dialog}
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
      {!shown && <SheetHelp />}
      {shown && (
        <Preview
          data={shown}
          busy={false}
          onTab={() => undefined}
          action={
            <Button
              disabled={save.isPending || shown.products === 0}
              onClick={() => replace.confirm(() => save.mutate())}
            >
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
  const replace = useReplaceConfirm('a sheet')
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
      {replace.dialog}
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
            <Button
              disabled={save.isPending || picked.preview.products === 0}
              onClick={() => replace.confirm(() => save.mutate())}
            >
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
