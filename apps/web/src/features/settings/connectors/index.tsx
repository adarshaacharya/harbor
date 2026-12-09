import { type AiTool, COURIER_INFO, type ConnectorItem } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { Check, ChevronDown, ChevronRight, Plug, ShieldCheck, Store } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import sheetsLogo from '@/assets/brands/google-sheets.svg'
import shopifyLogo from '@/assets/brands/shopify.svg'
import wooLogo from '@/assets/brands/woocommerce.svg'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { actionTemplatesQuery, aiToolsQuery, catalogSourceQuery, connectorsQuery, couriersQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ToolRow } from '../ai-tools'
import { AppCards, AppDialog, Logo } from '../ai-tools/templates'
import { EXAMPLES, ToolDialog, type ToolDraft } from '../ai-tools/tool-dialog'
import { ContentSection, SettingsBox } from '../components/content-section'
import { CourierLogo } from './couriers'
import { sheetStatus } from './sheet-page'
import { WebhooksSection } from './webhooks'

export const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/** How many agents may use a connector, in a few words. */
export const usedByText = (c: Pick<ConnectorItem, 'agents'>) =>
  c.agents.length ? `${c.agents.length} ${c.agents.length === 1 ? 'agent' : 'agents'}` : 'No agent yet'

/**
 * Everything the shop plugged in, in two parts: where its products come from (one choice), and the apps the AI can
 * use (connected on top, a catalogue to add from below). Building your own sits in the corner menu.
 */
export function SettingsConnectors() {
  const canEdit = useAbility().can('update', 'Workspace')
  const { app } = useSearch({ from: '/_authenticated/settings/connectors/' })
  const navigate = useNavigate({ from: '/settings/connectors/' })
  const { data: connectors = [], isPending } = useQuery(connectorsQuery)
  const { data: tools = [] } = useQuery(aiToolsQuery)
  const { data: templates = [] } = useQuery(actionTemplatesQuery)
  const { data: courierSettings = [] } = useQuery(couriersQuery)
  const couriers = courierSettings.filter((c) => c.hasKeys)
  const { data: catalog, isPending: catalogPending } = useQuery(catalogSourceQuery)
  const source = catalog?.source
  const current = PRODUCT_SOURCES.find((p) => p.kinds.includes(source?.kind ?? ''))
  // Apps from a template show as one row each; the rest are the shop's own APIs.
  const apps = templates.filter((t) => t.added)
  const apis = tools.filter((t) => !t.templateKey)
  const connected = apps.length + couriers.length + connectors.length + apis.length
  const [editing, setEditing] = useState<AiTool | ToolDraft | null>(null)
  const [openApp, setOpenApp] = useState<string>()
  const shownApp = apps.find((t) => t.key === openApp)

  return (
    <ContentSection
      title="Connectors"
      desc="Your products and the apps the AI can use."
      action={
        canEdit && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="max-md:h-10">
                Add your own
                <ChevronDown data-icon="inline-end" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem
                onSelect={() => setEditing(EXAMPLES[0].draft)}
                className="flex flex-col items-start gap-0.5"
              >
                <span className="font-medium">Your own API</span>
                <span className="text-xs text-muted-foreground">Let the AI read from or act in your system</span>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to="/settings/connectors/new" className="flex flex-col items-start gap-0.5">
                  <span className="font-medium">MCP address</span>
                  <span className="text-xs text-muted-foreground">Any app that gives you one</span>
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      }
    >
      <section className="flex flex-col gap-2.5">
        <h3 className="text-[13px] font-semibold text-foreground">Where your products come from</h3>
        {catalogPending ? (
          <Skeleton className="h-24 rounded-xl" />
        ) : (
          <div role="radiogroup" className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <SourceCard
              to={current ? current.to : '/products'}
              icon={<Store className="size-4.5 text-muted-foreground" />}
              title="Added here"
              hint={current ? `Turn off ${current.name} first` : 'You add them in Products'}
              selected={!current}
              disabled={!canEdit && Boolean(current)}
            />
            {PRODUCT_SOURCES.map((p) => {
              const selected = p === current
              const saved = catalog?.saved?.some((s) => p.kinds.includes(s.kind))
              return (
                <SourceCard
                  key={p.name}
                  to={p.to}
                  icon={<img src={p.logo} alt="" className="h-4.5" />}
                  title={p.name}
                  hint={selected && source ? sheetStatus(source) : saved ? 'Keys kept · switch back' : p.hint}
                  selected={selected}
                  broken={selected && Boolean(source?.lastError)}
                  disabled={!canEdit && !selected}
                />
              )
            })}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2.5">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-[13px] font-semibold text-foreground">Apps</h3>
          <p className="text-xs text-muted-foreground">The AI uses these to answer customers and help you.</p>
        </div>
        {isPending ? (
          <Skeleton className="h-16 rounded-xl" />
        ) : (
          connected > 0 && (
            <SettingsBox className="divide-y">
              {apps.map((t) => {
                const on = tools.some((tool) => tool.templateKey === t.key && tool.enabled)
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setOpenApp(t.key)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-accent/60"
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background">
                      <Logo template={t} className="size-4.5" />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-center gap-2 font-medium text-foreground">
                        {t.name}
                        <span
                          className={cn('size-1.5 rounded-full', on ? 'bg-success' : 'bg-faint-foreground')}
                          title={on ? 'On' : 'Off'}
                        />
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {t.tools[0]?.summary ?? t.description}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                  </button>
                )
              })}
              {couriers.map((c) => (
                <button
                  key={c.courier}
                  type="button"
                  onClick={() => void navigate({ search: { app: c.courier }, replace: true })}
                  className="flex w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-accent/60"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background">
                    <CourierLogo courier={c.courier} className="size-4.5" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-center gap-2 font-medium text-foreground">
                      {COURIER_INFO[c.courier].label}
                      <span
                        className={cn('size-1.5 rounded-full', c.enabled ? 'bg-success' : 'bg-faint-foreground')}
                        title={c.enabled ? 'On' : 'Off'}
                      />
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      Couriers · books deliveries after you approve{c.testMode ? ' · test mode' : ''}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </button>
              ))}
              {connectors.map((c) => (
                <ConnectorRow key={c.id} connector={c} />
              ))}
              {apis.map((tool) => (
                <ToolRow key={tool.id} tool={tool} canEdit={canEdit} onEdit={() => setEditing(tool)} />
              ))}
            </SettingsBox>
          )
        )}
        {canEdit && <AppCards open={app} onOpen={(key) => void navigate({ search: { app: key }, replace: true })} />}
      </section>
      <AppDialog
        template={shownApp}
        tools={tools.filter((t) => t.templateKey === openApp)}
        canEdit={canEdit}
        onEdit={(tool) => {
          setOpenApp(undefined)
          setEditing(tool)
        }}
        onClose={() => setOpenApp(undefined)}
      />
      <ToolDialog value={editing} onClose={() => setEditing(null)} />

      <WebhooksSection canEdit={canEdit} />

      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="mt-px size-3.5 shrink-0" />
        The AI that talks to customers only uses your products, apps and own APIs, never MCP apps.
      </p>
    </ContentSection>
  )
}

const PRODUCT_SOURCES = [
  {
    name: 'Google Sheets',
    kinds: ['google_sheets', 'sheet_link'],
    to: '/settings/connectors/sheet',
    logo: sheetsLogo,
    hint: 'The sheet you already keep',
  },
  {
    name: 'WooCommerce',
    kinds: ['woocommerce'],
    to: '/settings/connectors/woocommerce',
    logo: wooLogo,
    hint: 'Your WordPress shop',
  },
  {
    name: 'Shopify',
    kinds: ['shopify'],
    to: '/settings/connectors/shopify',
    logo: shopifyLogo,
    hint: 'Your Shopify store',
  },
]

/** One place products can come from; the chosen one is marked and opens its page. */
function SourceCard({
  to,
  icon,
  title,
  hint,
  selected,
  broken,
  disabled,
}: {
  to: string
  icon: ReactNode
  title: string
  hint: string
  selected: boolean
  broken?: boolean
  disabled?: boolean
}) {
  return (
    <Link
      to={to}
      role="radio"
      aria-checked={selected}
      aria-disabled={disabled}
      className={cn(
        'flex flex-col gap-2.5 rounded-xl border bg-card p-3.5 transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
        selected ? 'border-primary ring-1 ring-primary' : 'hover:bg-accent/60',
        disabled && 'pointer-events-none opacity-60',
      )}
    >
      <span className="flex items-center justify-between">
        <span className="flex size-8 items-center justify-center rounded-lg border bg-background">{icon}</span>
        <span
          className={cn(
            'flex size-4 items-center justify-center rounded-full border',
            selected && 'border-primary bg-primary text-primary-foreground',
          )}
        >
          {selected && <Check className="size-2.5" strokeWidth={3} />}
        </span>
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="font-medium text-foreground">{title}</span>
        <span className={cn('line-clamp-2 text-xs', broken ? 'text-destructive' : 'text-muted-foreground')}>
          {broken ? 'Last sync failed' : hint}
        </span>
      </span>
    </Link>
  )
}

function ConnectorRow({ connector: c }: { connector: ConnectorItem }) {
  const on = c.tools.filter((t) => t.mode !== 'never').length
  const broken = Boolean(c.lastError)
  return (
    <Link
      to="/settings/connectors/$connectorId"
      params={{ connectorId: c.id }}
      className={cn(
        'flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/60',
        !c.enabled && 'opacity-60',
      )}
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Plug className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2 font-medium text-foreground">
          {c.name}
          <span
            className={cn(
              'size-1.5 rounded-full',
              broken ? 'bg-destructive' : c.enabled ? 'bg-success' : 'bg-faint-foreground',
            )}
            title={broken ? 'Not connecting' : c.enabled ? 'On' : 'Off'}
          />
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {hostOf(c.url)} · {on} of {c.tools.length} tools on · {usedByText(c)}
          {c.stats.lastAt && ` · used ${formatDistanceToNowStrict(new Date(c.stats.lastAt), { addSuffix: true })}`}
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  )
}
