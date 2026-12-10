import type { ShopChange } from '@harbor/shared'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict, isToday, isYesterday } from 'date-fns'
import { Bot, Cog, RotateCcw, User } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAgents } from '@/features/agents/use-agents'
import { useAbility } from '@/hooks/use-ability'
import { shopChangesQuery, undoChange, undoSettingChange } from '@/lib/api'
import { KeyViews } from '../audit-log'
import { ContentSection, SettingsBox } from '../components/content-section'

const dayOf = (at: string) => {
  const d = new Date(at)
  return isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : format(d, 'd MMM yyyy')
}

const VERB: Record<ShopChange['source'], string> = {
  baseline: 'had',
  create: 'made',
  update: 'changed',
  delete: 'deleted',
  restore: 'brought back an earlier',
}

/** The thing that changed, linked to where it lives when it has a page. */
function Item({ change: c }: { change: ShopChange }) {
  const cls = 'font-medium text-foreground hover:underline'
  if (c.source === 'delete') return <span className="font-medium">{c.item}</span>
  switch (c.kind) {
    case 'routine':
      return (
        <Link to="/routines/$routineId" params={{ routineId: c.itemId }} className={cls}>
          {c.item}
        </Link>
      )
    case 'agent':
      return (
        <Link to="/agents/$agentId" params={{ agentId: c.itemId }} search={{ tab: 'instructions' }} className={cls}>
          {c.item}
        </Link>
      )
    case 'ai_settings':
      return (
        <Link to="/agents/$agentId" params={{ agentId: 'sales' }} search={{ tab: 'instructions' }} className={cls}>
          {c.item}
        </Link>
      )
    case 'skill':
      return (
        <Link to="/settings/playbooks" className={cls}>
          {c.item}
        </Link>
      )
    case 'knowledge':
      return (
        <Link to="/settings/knowledge" className={cls}>
          {c.item}
        </Link>
      )
    case 'catalogue':
      return (
        <Link to="/products" className={cls}>
          {c.item}
        </Link>
      )
    default:
      return <span className="font-medium">{c.item}</span>
  }
}

/**
 * Settings → History: what people and the AI changed in how the shop runs (routines, skills, rules, settings, the
 * catalogue), newest first, with why and an Undo that takes back only that change; "Keys viewed" shows who looked at
 * saved keys. Owners and admins.
 */
export function SettingsHistory() {
  const canManage = useAbility().can('update', 'Workspace')
  const [actor, setActor] = useState<'all' | 'ai' | 'owner' | 'keys'>('all')
  const queryClient = useQueryClient()
  const { nameOf } = useAgents()
  const { data, isPending, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery({
    ...shopChangesQuery(actor === 'all' || actor === 'keys' ? undefined : actor),
    enabled: canManage && actor !== 'keys',
  })
  const changes = data?.pages.flat() ?? []
  const days = new Map<string, ShopChange[]>()
  for (const c of changes) days.set(dayOf(c.at), [...(days.get(dayOf(c.at)) ?? []), c])

  const undo = useMutation({
    mutationFn: async (c: ShopChange) => {
      if (c.undo && 'revision' in c.undo) await undoSettingChange(c.undo.revision)
      else if (c.undo) await undoChange(c.undo.batch)
    },
    onSuccess: () => {
      toast.success('Undone')
      // An undo can touch anything on screen: routines, agents, skills, products.
      void queryClient.invalidateQueries()
    },
    onError: (err) => toast.error(err.message),
  })

  const who = (c: ShopChange) =>
    c.actor === 'ai'
      ? c.agentKey === 'mcp'
        ? 'Your AI app'
        : c.agentKey === 'learning'
          ? 'AI learning'
          : c.agentKey
            ? nameOf(c.agentKey)
            : 'The AI'
      : c.actor === 'owner'
        ? (c.userName ?? 'A teammate')
        : 'The app'

  if (!canManage) return null
  return (
    <ContentSection
      title="History"
      desc="What you, your team and the AI changed. Undo any of it."
      action={
        <Tabs value={actor} onValueChange={(v) => setActor(v as typeof actor)}>
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="ai">AI</TabsTrigger>
            <TabsTrigger value="owner">People</TabsTrigger>
            <TabsTrigger value="keys">Keys viewed</TabsTrigger>
          </TabsList>
        </Tabs>
      }
    >
      {actor === 'keys' ? (
        <KeyViews />
      ) : isPending ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : changes.length === 0 ? (
        <p className="text-muted-foreground">Nothing changed yet.</p>
      ) : (
        <div className="flex flex-col gap-5">
          {[...days].map(([day, list]) => (
            <section key={day} className="flex flex-col gap-2">
              <h3 className="text-[11px] font-semibold tracking-[0.04em] text-muted-foreground uppercase">{day}</h3>
              <SettingsBox className="divide-y">
                {list.map((c) => {
                  const Icon = c.actor === 'ai' ? Bot : c.actor === 'owner' ? User : Cog
                  return (
                    <div key={c.id} className="flex items-start gap-3 px-4 py-2.5">
                      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <p className="text-pretty text-foreground">
                          <span className="font-medium">{who(c)}</span>
                          {c.actor === 'ai' && c.userName && (
                            <span className="text-muted-foreground"> (approved by {c.userName})</span>
                          )}{' '}
                          {VERB[c.source]} <Item change={c} />
                          {c.source === 'restore' && ' version'}
                        </p>
                        {(c.what.length > 0 || c.reason) && (
                          <p className="text-xs text-pretty text-muted-foreground">
                            {c.what.slice(0, 3).join(' · ')}
                            {c.what.length > 3 && ` · ${c.what.length - 3} more`}
                            {c.reason && (
                              <>
                                {c.what.length > 0 && ' — '}
                                {c.reason}
                              </>
                            )}
                          </p>
                        )}
                      </div>
                      <time
                        dateTime={c.at}
                        title={new Date(c.at).toLocaleString()}
                        className="mt-0.5 w-20 shrink-0 text-end text-xs text-muted-foreground tabular-nums"
                      >
                        {isToday(new Date(c.at))
                          ? formatDistanceToNowStrict(new Date(c.at), { addSuffix: true })
                          : format(new Date(c.at), 'HH:mm')}
                      </time>
                      <div className="w-16 shrink-0 text-end">
                        {c.undone ? (
                          <span className="text-xs text-muted-foreground">Undone</span>
                        ) : (
                          c.undo && (
                            <Button size="xs" variant="ghost" disabled={undo.isPending} onClick={() => undo.mutate(c)}>
                              <RotateCcw data-icon="inline-start" />
                              Undo
                            </Button>
                          )
                        )}
                      </div>
                    </div>
                  )
                })}
              </SettingsBox>
            </section>
          ))}
          {hasNextPage && (
            <Button
              variant="ghost"
              size="sm"
              className="w-fit"
              disabled={isFetchingNextPage}
              onClick={() => void fetchNextPage()}
            >
              Show older
            </Button>
          )}
        </div>
      )}
    </ContentSection>
  )
}
