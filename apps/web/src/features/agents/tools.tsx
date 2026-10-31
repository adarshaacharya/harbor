import type { AgentSummary, ConnectorItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Blocks, Database, FileSpreadsheet, PencilLine, Plug, ShoppingBag, Webhook } from 'lucide-react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useAbility } from '@/hooks/use-ability'
import { aiToolsQuery, catalogSourceQuery, changeConnector, connectorsQuery } from '@/lib/api'
import { BuiltIn } from './wakes-on'

function Group({
  title,
  hint,
  action,
  children,
}: {
  title: string
  hint?: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      <ul className="flex flex-col divide-y rounded-xl border">{children}</ul>
    </section>
  )
}

function Row({
  icon: Icon,
  title,
  detail,
  end,
}: {
  icon: typeof Database
  title: string
  detail: string
  end: ReactNode
}) {
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium text-foreground">{title}</span>
        <span className="truncate text-xs text-muted-foreground">{detail}</span>
      </span>
      {end}
    </li>
  )
}

const setUp = (to: '/settings/connectors' | '/settings/ai-tools', label = 'Set up →') => (
  <Link to={to} className="shrink-0 text-xs font-medium text-primary hover:underline">
    {label}
  </Link>
)

/** What the sales agent can use; the ask-first rules for it follow below this. */
export function SalesTools() {
  const { data: catalog } = useQuery(catalogSourceQuery)
  const { data: apis = [] } = useQuery(aiToolsQuery)
  const store =
    catalog?.source?.kind === 'shopify' ? 'Shopify' : catalog?.source?.kind === 'woocommerce' ? 'WooCommerce' : null
  return (
    <Group title="What it can use" hint="It never gets owner tools or connectors: it talks to customers.">
      <Row
        icon={ShoppingBag}
        title="Products and stock"
        detail="Prices always come from your catalogue"
        end={<BuiltIn />}
      />
      <Row
        icon={PencilLine}
        title="Orders and payment links"
        detail="Places orders, sends payment details"
        end={<BuiltIn />}
      />
      {store && (
        <Row icon={Blocks} title={store} detail="Order lookup, discount codes, checkout links" end={<BuiltIn />} />
      )}
      <Row
        icon={Webhook}
        title="Your own APIs"
        detail={apis.length ? `${apis.length} added` : 'None yet'}
        end={setUp('/settings/ai-tools', apis.length ? 'Manage →' : 'Add →')}
      />
    </Group>
  )
}

/** What an agent that works for the team can use: built-in shop tools, and the connectors opened to it. */
export function TeamTools({ agent }: { agent: AgentSummary }) {
  const { data: connectors, isPending } = useQuery(connectorsQuery)
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Group title="Built in" hint="Changes to stock, prices, orders and messages always ask you first.">
        <Row
          icon={Database}
          title="Shop data"
          detail="Chats, orders, customers, products and reports"
          end={<BuiltIn />}
        />
        <Row
          icon={PencilLine}
          title="Changes"
          detail="Stock, prices, orders, messages, after your yes"
          end={<BuiltIn />}
        />
        <Row
          icon={FileSpreadsheet}
          title="Files"
          detail="Reads what you send; makes charts, Excel and PDF"
          end={<BuiltIn />}
        />
      </Group>
      <Group
        title="Connectors"
        hint="Outside services. In Autopilot jobs it only gets tools set to Auto."
        action={setUp('/settings/connectors', 'Add →')}
      >
        {isPending && (
          <li className="p-3">
            <Skeleton className="h-10" />
          </li>
        )}
        {connectors?.length === 0 && (
          <li className="px-4 py-6 text-center text-muted-foreground">No connectors yet.</li>
        )}
        {connectors?.map((c) => (
          <ConnectorRow key={c.id} connector={c} agent={agent} />
        ))}
      </Group>
    </div>
  )
}

function ConnectorRow({ connector: c, agent }: { connector: ConnectorItem; agent: AgentSummary }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const toggle = useMutation({
    mutationFn: (on: boolean) =>
      changeConnector(c.id, { agents: on ? [...c.agents, agent.id] : c.agents.filter((a) => a !== agent.id) }),
    onSuccess: (_, on) => {
      void queryClient.invalidateQueries({ queryKey: connectorsQuery.queryKey })
      toast.success(on ? `${agent.name} can use ${c.name}` : `${agent.name} no longer uses ${c.name}`)
    },
    onError: (err) => toast.error(err.message),
  })
  const on = toggle.isPending ? Boolean(toggle.variables) : c.agents.includes(agent.id)
  const live = c.tools.filter((t) => t.mode !== 'never').length
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Plug className="size-4" />
      </span>
      <Link
        to="/settings/connectors/$connectorId"
        params={{ connectorId: c.id }}
        className="flex min-w-0 flex-1 flex-col hover:underline"
      >
        <span className="truncate font-medium text-foreground">{c.name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {c.enabled ? `${live} of ${c.tools.length} tools on` : 'Switched off'}
        </span>
      </Link>
      <Switch
        aria-label={`${agent.name} can use ${c.name}`}
        checked={on}
        disabled={!canEdit || toggle.isPending}
        onCheckedChange={(next) => toggle.mutate(next)}
      />
    </li>
  )
}
