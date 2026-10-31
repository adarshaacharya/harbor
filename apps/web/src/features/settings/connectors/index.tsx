import type { ConnectorItem } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { Bot, ChevronRight, Code, Plug, Plus, ShieldCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import sheetsLogo from '@/assets/brands/google-sheets.svg'
import shopifyLogo from '@/assets/brands/shopify.svg'
import wooLogo from '@/assets/brands/woocommerce.svg'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { aiToolsQuery, catalogSourceQuery, connectorsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'
import { sheetStatus } from './sheet-page'

export const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/** Who may use a connector, in a few words. */
export const usedByText = (c: Pick<ConnectorItem, 'usedBy'>) =>
  [c.usedBy.assistant && 'Assistant', c.usedBy.automations && 'Automations'].filter(Boolean).join(' · ') || 'Nobody yet'

/**
 * Everything the shop plugged in, in one place: what's connected (its products source, services over MCP, its own
 * APIs) on top, and what can be added below as cards. One way in for each, nothing listed twice.
 */
export function SettingsConnectors() {
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: connectors = [], isPending } = useQuery(connectorsQuery)
  const { data: apis = [] } = useQuery(aiToolsQuery)
  const { data: catalog, isPending: catalogPending } = useQuery(catalogSourceQuery)
  const source = catalog?.source
  const products = PRODUCT_SOURCES.find((p) => p.kinds.includes(source?.kind ?? ''))
  const saved = (catalog?.saved ?? []).flatMap((s) => {
    const kind = PRODUCT_SOURCES.find((p) => p.kinds.includes(s.kind))
    return kind ? [{ source: s, kind }] : []
  })
  const connectedCount = (source ? 1 : 0) + saved.length + connectors.length + (apis.length ? 1 : 0)

  return (
    <ContentSection title="Connectors" desc="Bring in your products and the tools your shop already uses.">
      {isPending || catalogPending ? (
        <Skeleton className="h-32 rounded-xl" />
      ) : (
        connectedCount > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-[13px] font-semibold text-foreground">Connected</h3>
            <SettingsBox className="divide-y">
              {source && products && (
                <LinkRow
                  to={products.to}
                  icon={<img src={products.logo} alt="" className="h-4.5" />}
                  title={products.name}
                  hint={`Products · ${sheetStatus(source)}`}
                  status={source.lastError ? 'broken' : 'on'}
                />
              )}
              {saved.map(({ source: s, kind }) => (
                <LinkRow
                  key={s.id}
                  to={kind.to}
                  icon={<img src={kind.logo} alt="" className="h-4.5 opacity-60" />}
                  title={kind.name}
                  hint="Products · saved, not in use"
                />
              ))}
              {connectors.map((c) => (
                <ConnectorRow key={c.id} connector={c} />
              ))}
              {apis.length > 0 && (
                <LinkRow
                  to="/settings/ai-tools"
                  icon={<Code className="size-4" />}
                  title="Your own APIs"
                  hint={`${apis.length} ${apis.length === 1 ? 'tool' : 'tools'} · the customer AI can use these`}
                  status="on"
                />
              )}
            </SettingsBox>
          </section>
        )
      )}

      {canEdit && (
        <>
          <section className="flex flex-col gap-2">
            <h3 className="text-[13px] font-semibold text-foreground">Products</h3>
            <p className="-mt-1 text-xs text-muted-foreground">
              {source ? 'One at a time: connecting another replaces the current one.' : 'Sell what you already list.'}
            </p>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {PRODUCT_SOURCES.filter((p) => p !== products && !saved.some((s) => s.kind === p)).map((p) => (
                <AddCard
                  key={p.name}
                  to={p.to}
                  icon={<img src={p.logo} alt="" className="h-5" />}
                  title={p.name}
                  hint={p.hint}
                />
              ))}
            </div>
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="text-[13px] font-semibold text-foreground">Tools</h3>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              <AddCard
                to="/settings/connectors/new"
                icon={<Plug className="size-4.5" />}
                title="Any service"
                hint="Any app with an MCP address; it acts only once you say yes"
              />
              {apis.length === 0 && (
                <AddCard
                  to="/settings/ai-tools"
                  icon={<Code className="size-4.5" />}
                  title="Your own API"
                  hint="Let the AI check your own systems, like stock or bookings"
                />
              )}
              <AddCard
                to="/settings/agents"
                icon={<Bot className="size-4.5" />}
                title="Claude & ChatGPT"
                hint="Look up and manage this shop from their apps"
              />
            </div>
          </section>
        </>
      )}

      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="mt-px size-3.5 shrink-0" />
        The AI that talks to customers only uses your products and your own APIs, never other connectors.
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
    hint: 'Sell from the sheet you already keep',
  },
  {
    name: 'WooCommerce',
    kinds: ['woocommerce'],
    to: '/settings/connectors/woocommerce',
    logo: wooLogo,
    hint: 'Products and stock from your WordPress shop',
  },
  {
    name: 'Shopify',
    kinds: ['shopify'],
    to: '/settings/connectors/shopify',
    logo: shopifyLogo,
    hint: 'Products and stock from your Shopify store',
  },
]

/** Something that can be added: a card that opens its own page. */
function AddCard({ to, icon, title, hint }: { to: string; icon: ReactNode; title: string; hint: string }) {
  return (
    <Link
      to={to}
      className="group flex flex-col gap-2.5 rounded-xl border bg-card p-4 transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <span className="flex items-center justify-between">
        <span className="flex size-9 items-center justify-center rounded-[9px] border bg-background text-muted-foreground">
          {icon}
        </span>
        <Plus className="size-4 text-faint-foreground transition-colors group-hover:text-foreground" />
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="font-medium text-foreground">{title}</span>
        <span className="text-pretty text-xs text-muted-foreground">{hint}</span>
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

function LinkRow({
  to,
  icon,
  title,
  hint,
  status,
}: {
  to: string
  icon: ReactNode
  title: string
  hint: string
  status?: 'on' | 'broken'
}) {
  return (
    <Link to={to} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/60">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2 font-medium text-foreground">
          {title}
          {status && (
            <span
              className={cn('size-1.5 rounded-full', status === 'broken' ? 'bg-destructive' : 'bg-success')}
              title={status === 'broken' ? 'Last sync failed' : 'Connected'}
            />
          )}
        </span>
        <span className="truncate text-xs text-muted-foreground">{hint}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  )
}
