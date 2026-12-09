import { CONNECTOR_MODES, type ConnectorItem, type ConnectorMode } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { format } from 'date-fns'
import { ArrowLeft, MoreHorizontal, PauseCircle, RefreshCw, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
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
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useAgents } from '@/features/agents/use-agents'
import { useAbility } from '@/hooks/use-ability'
import { changeConnector, connectorCallsQuery, connectorsQuery, deleteConnector, refreshConnector } from '@/lib/api'
import { cn } from '@/lib/utils'
import { SettingsBox } from '../components/content-section'
import { hostOf } from '.'
import { ConnectionForm } from './connection-form'

const MODE: Record<ConnectorMode, { label: string; hint: string }> = {
  auto: { label: 'Auto', hint: 'Runs on its own' },
  ask: { label: 'Ask me', hint: 'Waits for your OK in the chat; automations skip it' },
  never: { label: 'Never', hint: 'Not offered to the AI' },
}

/** One connector: on or off, who may use it, each tool's mode, the connection, and recent calls. */
export function ConnectorPage({ connectorId }: { connectorId: string }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const teamAgents = useAgents().agents.filter((a) => a.kind === 'owner')
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: connectors, isPending } = useQuery(connectorsQuery)
  const connector = connectors?.find((c) => c.id === connectorId)
  const [confirm, setConfirm] = useState(false)
  const [pausing, setPausing] = useState(false)
  const set = (next: ConnectorItem) =>
    queryClient.setQueryData(connectorsQuery.queryKey, (list = []) => list.map((c) => (c.id === next.id ? next : c)))
  const change = useMutation({
    mutationFn: (body: Parameters<typeof changeConnector>[1]) => changeConnector(connectorId, body),
    onSuccess: set,
    onError: (err) => toast.error(err.message),
  })
  const refresh = useMutation({
    mutationFn: () => refreshConnector(connectorId),
    onSuccess: (next) => {
      set(next)
      toast.success(`${next.tools.length} tools found`)
    },
    onError: (err) => {
      toast.error(err.message)
      void queryClient.invalidateQueries({ queryKey: connectorsQuery.queryKey })
    },
  })
  const remove = useMutation({
    mutationFn: () => deleteConnector(connectorId),
    onSuccess: () => {
      toast.success('Connector removed')
      void queryClient.invalidateQueries({ queryKey: connectorsQuery.queryKey })
      void navigate({ to: '/settings/connectors' })
    },
    onError: (err) => toast.error(err.message),
  })

  if (isPending) return <Skeleton className="h-96 rounded-xl" />
  if (!connector)
    return (
      <div className="flex flex-col items-start gap-3 text-muted-foreground">
        This connector was removed.
        <Button asChild variant="outline" size="sm">
          <Link to="/settings/connectors">Back to connectors</Link>
        </Button>
      </div>
    )

  const c = connector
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
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
            <h2 className="text-base font-semibold tracking-[-0.01em] text-foreground md:text-[17px]">{c.name}</h2>
            <p className="truncate text-muted-foreground">
              {hostOf(c.url)} · {c.stats.calls7d} {c.stats.calls7d === 1 ? 'call' : 'calls'} this week
              {c.stats.failed7d > 0 && `, ${c.stats.failed7d} failed`}
            </p>
          </div>
          <span className="flex items-center gap-2 text-muted-foreground">
            {c.offUntil ? `Off until ${format(new Date(c.offUntil), 'd MMM')}` : c.enabled ? 'On' : 'Off'}
            <Switch
              checked={c.enabled && !c.offUntil}
              disabled={!canEdit || change.isPending}
              onCheckedChange={(enabled) => change.mutate({ enabled })}
              aria-label={`${c.name} on or off`}
            />
          </span>
          {canEdit && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="ghost" aria-label="More">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setPausing(true)}>
                  <PauseCircle />
                  Turn off until…
                </DropdownMenuItem>
                <DropdownMenuItem disabled={refresh.isPending} onClick={() => refresh.mutate()}>
                  <RefreshCw />
                  Check tools again
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onClick={() => setConfirm(true)}>
                  <Trash2 />
                  Remove connector
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {c.lastError && (
          <div className="flex gap-2 rounded-[10px] bg-destructive/8 px-3 py-2.5 text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            <span className="text-pretty">Not connecting: {c.lastError}</span>
          </div>
        )}
      </div>

      <section className="flex flex-col gap-2.5">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-[13px] font-semibold text-foreground">Agents</h3>
          <p className="text-xs text-muted-foreground">
            In routines they only get tools on Auto, since nobody is there to approve.
          </p>
        </div>
        <SettingsBox className="divide-y">
          {teamAgents.map((a) => (
            <div key={a.id} className="flex items-center gap-4 px-4 py-3">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-medium text-foreground">{a.name}</span>
                <span className="truncate text-xs text-muted-foreground">{a.job}</span>
              </span>
              <Switch
                checked={c.agents.includes(a.id)}
                disabled={!canEdit || change.isPending}
                onCheckedChange={(on) =>
                  change.mutate({ agents: on ? [...c.agents, a.id] : c.agents.filter((x) => x !== a.id) })
                }
                aria-label={`${a.name} can use it`}
              />
            </div>
          ))}
          <div className="flex items-center gap-2 px-4 py-3 text-xs text-muted-foreground">
            <ShieldCheck className="size-3.5 shrink-0" />
            The AI that talks to customers never uses connectors.
          </div>
        </SettingsBox>
      </section>

      <section className="flex flex-col gap-2.5">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-[13px] font-semibold text-foreground">Tools · {c.tools.length}</h3>
          <p className="text-xs text-muted-foreground">
            Anything that changes something should stay on Ask me. Tools marked read-only by the service start on Auto.
          </p>
        </div>
        {c.tools.length === 0 ? (
          <p className="text-muted-foreground">This server has no tools.</p>
        ) : (
          <SettingsBox className="divide-y">
            {c.tools.map((t) => (
              <div key={t.name} className="flex flex-col gap-2 px-4 py-3 md:flex-row md:items-center md:gap-4">
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-center gap-2 font-medium text-foreground">
                    {t.title ?? t.name.replaceAll('_', ' ')}
                    {t.readOnly && (
                      <span className="rounded-full bg-muted px-1.5 text-[10px] font-normal text-muted-foreground">
                        read-only
                      </span>
                    )}
                  </span>
                  {t.description && <span className="line-clamp-2 text-xs text-muted-foreground">{t.description}</span>}
                  {t.alwaysAsks && <span className="text-xs text-muted-foreground">Money always asks you.</span>}
                </span>
                <fieldset aria-label={t.name} className="flex shrink-0 gap-0.5 rounded-lg bg-muted p-0.5">
                  {CONNECTOR_MODES.map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={t.mode === mode}
                      title={mode === 'auto' && t.alwaysAsks ? 'Money always asks you' : MODE[mode].hint}
                      disabled={!canEdit || change.isPending || (mode === 'auto' && t.alwaysAsks)}
                      onClick={() => t.mode !== mode && change.mutate({ modes: { [t.name]: mode } })}
                      className={cn(
                        'h-7 rounded-md px-2.5 text-xs font-medium transition-colors disabled:opacity-60',
                        t.mode === mode
                          ? cn('bg-background shadow-xs', 'text-foreground')
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {MODE[mode].label}
                    </button>
                  ))}
                </fieldset>
              </div>
            ))}
          </SettingsBox>
        )}
      </section>

      <Activity connectorId={c.id} />

      {canEdit && (
        <section className="flex flex-col gap-2.5">
          <h3 className="text-[13px] font-semibold text-foreground">Connection</h3>
          <ConnectionForm connector={c} />
        </section>
      )}

      <Dialog open={pausing} onOpenChange={setPausing}>
        <DialogContent className="sm:max-w-sm">
          {pausing && (
            <PauseForm
              name={c.name}
              onPause={(until) =>
                change.mutate(
                  { offUntil: until },
                  {
                    onSuccess: (next) => {
                      set(next)
                      setPausing(false)
                      toast.success(`${c.name} is off until ${format(new Date(until), 'd MMM')}`)
                    },
                  },
                )
              }
              onCancel={() => setPausing(false)}
            />
          )}
        </DialogContent>
      </Dialog>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {c.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The AI stops using it and its key is deleted. To pause it instead, switch it off.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction className={buttonVariants({ variant: 'destructive' })} onClick={() => remove.mutate()}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function Activity({ connectorId }: { connectorId: string }) {
  const { data: calls = [] } = useQuery(connectorCallsQuery(connectorId))
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-[13px] font-semibold text-foreground">Recent calls</h3>
      {calls.length === 0 ? (
        <p className="text-muted-foreground">No calls yet. They show here once the AI uses a tool.</p>
      ) : (
        <SettingsBox className="divide-y">
          {calls.map((call) => (
            <div key={call.id} className="flex items-center gap-3 px-4 py-2.5">
              <span className={cn('size-1.5 shrink-0 rounded-full', call.ok ? 'bg-success' : 'bg-destructive')} />
              <span className="min-w-0 flex-1 truncate text-foreground">
                {call.tool.replaceAll('_', ' ')}
                {call.error && <span className="text-destructive"> · {call.error}</span>}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {(call.durationMs / 1000).toFixed(1)}s · {format(new Date(call.createdAt), 'd MMM, HH:mm')}
              </span>
            </div>
          ))}
        </SettingsBox>
      )}
    </section>
  )
}

/** Off until a day (a holiday, a store being moved); it comes back on its own at the start of that day. */
function PauseForm({
  name,
  onPause,
  onCancel,
}: {
  name: string
  onPause: (until: string) => void
  onCancel: () => void
}) {
  const tomorrow = format(new Date(Date.now() + 86_400_000), 'yyyy-MM-dd')
  const [day, setDay] = useState(tomorrow)
  return (
    <form
      className="flex flex-col gap-4 text-[13px]"
      onSubmit={(e) => {
        e.preventDefault()
        onPause(new Date(`${day}T00:00`).toISOString())
      }}
    >
      <DialogHeader>
        <DialogTitle className="text-[15px]">Turn off {name} until</DialogTitle>
      </DialogHeader>
      <Input type="date" aria-label="Back on" min={tomorrow} value={day} onChange={(e) => setDay(e.target.value)} />
      <DialogFooter>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!day || day < tomorrow}>
          Turn off
        </Button>
      </DialogFooter>
    </form>
  )
}
