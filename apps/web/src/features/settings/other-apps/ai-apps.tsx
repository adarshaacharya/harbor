import type { ConnectedAppItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { agentInfoQuery, agentTokensQuery, connectedAppsQuery, disconnectApp, shopsQuery } from '@/lib/api'
import { AI_CLIENTS, type AiClient, type ClientContext } from './ai-clients'
import { AppCard, ago, Part, Steps } from './parts'
import { PersonalTokens } from './tokens'

/** The app a connection belongs to, from the name it signed in with (else its web address); others are "Any MCP app". */
const clientFor = (app: ConnectedAppItem) =>
  (
    AI_CLIENTS.find((c) => c.match?.test(app.name)) ??
    (app.uri ? AI_CLIENTS.find((c) => c.match?.test(app.uri ?? '')) : undefined)
  )?.key ?? 'any'

/** A short name for this shop's server in the AI app, e.g. "my-shop". */
const serverName = (shop: string) =>
  shop
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'harbor'

function useClientContext(): ClientContext & { isPublic: boolean } {
  const { data: info } = useQuery(agentInfoQuery)
  const { data: shops } = useQuery(shopsQuery)
  const shop = shops?.shops.find((s) => s.id === shops.current)?.name ?? 'My shop'
  return { url: info?.url ?? '', shop, name: serverName(shop), isPublic: info?.public ?? true }
}

/** One AI app: its card, and the dialog with that app's own setup steps. */
export function AiClientCard({ client }: { client: AiClient }) {
  const { data: apps } = useQuery(connectedAppsQuery)
  const { data: tokens } = useQuery({ ...agentTokensQuery, enabled: client.key === 'any' })
  const mine = (apps ?? []).filter((a) => clientFor(a) === client.key)
  const tokenCount = client.key === 'any' ? (tokens?.length ?? 0) : 0
  const latest = mine[0]
  const status = latest
    ? `Connected ${ago(latest.createdAt)}`
    : tokenCount
      ? `${tokenCount} personal token${tokenCount === 1 ? '' : 's'}`
      : 'Not connected'

  return (
    <Dialog>
      <AppCard
        mark={client.mark}
        name={client.name}
        line={client.line}
        status={status}
        on={mine.length > 0 || tokenCount > 0}
      />
      <DialogContent className="max-h-[90dvh] gap-5 overflow-y-auto sm:max-w-lg">
        <ClientSetup client={client} connected={mine} />
      </DialogContent>
    </Dialog>
  )
}

function ClientSetup({ client, connected }: { client: AiClient; connected: ConnectedAppItem[] }) {
  const ctx = useClientContext()
  const open = client.open?.(ctx)
  return (
    <>
      <DialogHeader className="flex-row items-center gap-3 text-start">
        {client.mark}
        <div className="flex flex-col gap-0.5">
          <DialogTitle>{client.title ?? `Use your shop in ${client.name}`}</DialogTitle>
          <DialogDescription>{client.line}</DialogDescription>
        </div>
      </DialogHeader>
      {connected.length > 0 && <Connected apps={connected} />}
      {client.cloud && !ctx.isPublic && (
        <p className="flex items-start gap-2 rounded-[10px] border border-warning/40 bg-warning/5 p-3 text-[13px]">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
          {client.name} reaches your shop over the internet, so it needs a public web address (PUBLIC_URL). Ask whoever
          installed Harbor.
        </p>
      )}
      <Part title={connected.length ? 'Connect again' : 'Set up'}>
        <Steps steps={client.steps(ctx)} />
      </Part>
      {client.key === 'any' && <PersonalTokens url={ctx.url} />}
      <DialogFooter className="items-center sm:justify-between">
        {client.docs ? (
          <a
            href={client.docs}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            {client.name} help
          </a>
        ) : (
          <span />
        )}
        {/* The address and commands are in the steps; only a one-click install gets a button. Links into an
            installed app (cursor://) open in place, web links in a new tab. */}
        {open && (
          <Button size="sm" asChild disabled={!ctx.url}>
            <a href={open.href} {...(open.href.startsWith('https:') ? { target: '_blank', rel: 'noreferrer' } : {})}>
              {open.label}
              <ExternalLink data-icon="inline-end" />
            </a>
          </Button>
        )}
      </DialogFooter>
    </>
  )
}

/** This app's sign-ins to the shop, each one cut off with Disconnect. */
function Connected({ apps }: { apps: ConnectedAppItem[] }) {
  const queryClient = useQueryClient()
  const disconnect = useMutation({
    mutationFn: disconnectApp,
    onSuccess: () => {
      toast.success('Disconnected. The app can no longer reach this shop.')
      void queryClient.invalidateQueries({ queryKey: connectedAppsQuery.queryKey })
    },
  })
  return (
    <Part title="Connected">
      <ul className="flex flex-col divide-y rounded-[10px] border">
        {apps.map((a) => (
          <li key={a.id} className="flex items-center gap-3 px-3.5 py-2.5">
            <span className="size-1.5 shrink-0 rounded-full bg-success" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex items-center gap-2 text-foreground">
                <span className="truncate">{a.name}</span>
                {a.scope === 'write' && <Badge variant="warning">Can change</Badge>}
              </span>
              <span className="text-xs text-muted-foreground">Connected {ago(a.createdAt)}</span>
            </span>
            <Button variant="ghost" size="sm" disabled={disconnect.isPending} onClick={() => disconnect.mutate(a.id)}>
              Disconnect
            </Button>
          </li>
        ))}
      </ul>
    </Part>
  )
}
