import type { ConnectorItem } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { Bot, ChevronRight, Code, Plug, Plus, ShieldCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import sheetsLogo from '@/assets/brands/google-sheets.svg'
import wooLogo from '@/assets/brands/woocommerce.svg'
import { Button } from '@/components/ui/button'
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
 * Everything the shop plugged in, in one place: connected MCP servers, its own APIs (AI tools), and the other
 * direction, Claude and ChatGPT using this shop.
 */
export function SettingsConnectors() {
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: connectors, isPending } = useQuery(connectorsQuery)
  const { data: apis = [] } = useQuery(aiToolsQuery)
  const { data: catalog } = useQuery(catalogSourceQuery)
  const source = catalog?.source
  const sheet = source?.kind === 'woocommerce' ? null : source
  const store = source?.kind === 'woocommerce' ? source : null

  return (
    <ContentSection
      title="Connectors"
      desc="Give your assistant and automations your other tools."
      action={
        canEdit && (
          <Button asChild className="max-md:h-10">
            <Link to="/settings/connectors/new">
              <Plus data-icon="inline-start" />
              Add connector
            </Link>
          </Button>
        )
      }
    >
      <section className="flex flex-col gap-2">
        <h3 className="text-[13px] font-semibold text-foreground">Products</h3>
        <SettingsBox>
          <LinkRow
            to="/settings/connectors/sheet"
            icon={<img src={sheetsLogo} alt="" className="h-4.5" />}
            title="Google Sheets"
            hint={sheet ? sheetStatus(sheet) : 'Sell from the sheet you already keep.'}
            status={sheet ? (sheet.lastError ? 'broken' : 'on') : undefined}
          />
          <LinkRow
            to="/settings/connectors/woocommerce"
            icon={<img src={wooLogo} alt="" className="h-4.5" />}
            title="WooCommerce"
            hint={store ? sheetStatus(store) : 'Sell what’s in your WordPress shop.'}
            status={store ? (store.lastError ? 'broken' : 'on') : undefined}
          />
        </SettingsBox>
      </section>

      {isPending && <Skeleton className="h-32 rounded-xl" />}
      {connectors && connectors.length === 0 && (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center">
          <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <Plug className="size-5" />
          </span>
          <span className="font-medium text-foreground">Connect a service your shop uses</span>
          <span className="max-w-96 text-pretty text-muted-foreground">
            Any service with an MCP address: your assistant can look things up there, and do things once you say yes.
          </span>
          {canEdit && (
            <Button asChild variant="outline" size="sm">
              <Link to="/settings/connectors/new">Add connector</Link>
            </Button>
          )}
        </div>
      )}
      {connectors && connectors.length > 0 && (
        <SettingsBox className="divide-y">
          {connectors.map((c) => (
            <ConnectorRow key={c.id} connector={c} />
          ))}
        </SettingsBox>
      )}

      <section className="flex flex-col gap-2">
        <h3 className="text-[13px] font-semibold text-foreground">More ways to connect</h3>
        <SettingsBox className="divide-y">
          <LinkRow
            to="/settings/ai-tools"
            icon={<Code className="size-4" />}
            title="Your own APIs"
            hint={
              apis.length
                ? `${apis.length} ${apis.length === 1 ? 'tool' : 'tools'} · the customer AI can use these`
                : 'Let the AI call your own systems, like stock or bookings'
            }
          />
          <LinkRow
            to="/settings/agents"
            icon={<Bot className="size-4" />}
            title="Use this shop from Claude & ChatGPT"
            hint="The other way round: their apps look up and manage your shop"
          />
        </SettingsBox>
      </section>

      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="mt-px size-3.5 shrink-0" />
        The AI that talks to customers only uses your products and your own APIs, never other connectors.
      </p>
    </ContentSection>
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
