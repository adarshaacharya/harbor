import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type { Post, PostAccount } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  addDays,
  addMonths,
  addWeeks,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  getISODay,
  isBefore,
  isSameDay,
  isSameMonth,
  isToday,
  setHours,
  setMinutes,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from 'date-fns'
import { Bot, ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { movePost, postInsightsQuery, postsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { AccountMarks, at, firstLine, isIdea, Thumb } from './parts'

/** The hours the week shows, and each hour's height in pixels. */
const FIRST_HOUR = 6
const LAST_HOUR = 23
const HOUR_PX = 52
const HOURS = Array.from({ length: LAST_HOUR - FIRST_HOUR }, (_, i) => FIRST_HOUR + i)

/** Posts that can be moved: not out yet, and not already going. */
const movable = (p: Post) => p.status === 'draft' || p.status === 'approval' || p.status === 'scheduled'

type Props = {
  posts: Post[]
  accounts: PostAccount[]
  view: 'week' | 'month'
  date: Date
  onView: (view: 'week' | 'month') => void
  onDate: (date: Date) => void
  onOpen: (id?: string, at?: Date) => void
  canEdit: boolean
}

/**
 * The posting calendar: a week of hours like a calendar app (the default) or a month. Drag a post, or a draft from
 * No date, to another time; it keeps waiting for the owner if it did, and scheduled ones go out at the new time.
 * The shop's best hours (from the last 30 days) are shaded.
 */
export function PostCalendar({ posts, accounts, view, date, onView, onDate, onOpen, canEdit }: Props) {
  const queryClient = useQueryClient()
  const [dragging, setDragging] = useState<Post | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  )
  const move = useMutation({
    mutationFn: ({ id, to }: { id: string; to: Date }) => movePost(id, to),
    onMutate: async ({ id, to }) => {
      await queryClient.cancelQueries({ queryKey: postsQuery.queryKey })
      const before = queryClient.getQueryData(postsQuery.queryKey)
      queryClient.setQueryData(postsQuery.queryKey, (d) =>
        d ? { ...d, posts: d.posts.map((p) => (p.id === id ? { ...p, scheduledAt: to.toISOString() } : p)) } : d,
      )
      return { before }
    },
    onError: (err, _v, context) => {
      if (context?.before) queryClient.setQueryData(postsQuery.queryKey, context.before)
      toast.error(err instanceof Error ? err.message : 'Couldn’t move it')
    },
    onSuccess: (post) => toast.success(`Moved to ${format(new Date(post.scheduledAt ?? ''), 'EEE d MMM, h:mm a')}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: postsQuery.queryKey }),
  })

  const onDragStart = (e: DragStartEvent) => setDragging(posts.find((p) => p.id === e.active.id) ?? null)
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null)
    const post = posts.find((p) => p.id === e.active.id)
    const slot = e.over?.data.current as { at: Date } | undefined
    if (!post || !slot) return
    let to = slot.at
    // Dropped on a day (month view): keep its time of day, or 6 pm for one that had none.
    if (view === 'month') {
      const was = at(post)
      to = setMinutes(setHours(slot.at, was ? was.getHours() : 18), was ? was.getMinutes() : 0)
    }
    if (isBefore(to, new Date())) return void toast.error('Pick a time that hasn’t passed')
    if (at(post)?.getTime() === to.getTime()) return
    move.mutate({ id: post.id, to })
  }

  const undated = posts.filter((p) => !at(p) && (p.status === 'draft' || p.status === 'approval'))
  const shift = (n: number) => onDate(view === 'week' ? addWeeks(date, n) : addMonths(date, n))
  const weekStart = startOfWeek(date)
  const title =
    view === 'month' || isSameMonth(weekStart, addDays(weekStart, 6))
      ? format(date, 'MMMM yyyy')
      : `${format(weekStart, 'MMM')} – ${format(addDays(weekStart, 6), 'MMM yyyy')}`

  return (
    <DndContext
      sensors={sensors}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDragging(null)}
    >
      <div className="flex flex-col gap-3 px-4 pt-1 pb-8 md:px-6">
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="outline" size="sm" onClick={() => onDate(new Date())}>
            Today
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Previous ${view}`} onClick={() => shift(-1)}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Next ${view}`} onClick={() => shift(1)}>
            <ChevronRight />
          </Button>
          <h2 className="ms-1 text-sm font-semibold text-foreground">{title}</h2>
          <div className="flex-1" />
          {view === 'week' && (
            <span className="me-2 hidden items-center gap-1.5 text-xs text-muted-foreground @min-[700px]/posts:flex">
              <span className="size-3 rounded-sm bg-primary/10 ring-1 ring-primary/20" />
              Your best times
            </span>
          )}
          <fieldset aria-label="View" className="flex rounded-lg bg-muted p-0.5 text-xs">
            {(['week', 'month'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => onView(v)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-muted-foreground capitalize hover:text-foreground',
                  view === v && 'bg-background text-foreground shadow-xs',
                )}
              >
                {v}
              </button>
            ))}
          </fieldset>
        </div>
        <div className="flex flex-col gap-4 @min-[900px]/posts:flex-row @min-[900px]/posts:items-start">
          <div className="min-w-0 flex-1">
            {view === 'week' ? (
              <WeekGrid posts={posts} accounts={accounts} start={weekStart} onOpen={onOpen} canEdit={canEdit} />
            ) : (
              <MonthGrid
                posts={posts}
                accounts={accounts}
                month={startOfMonth(date)}
                onOpen={onOpen}
                canEdit={canEdit}
              />
            )}
          </div>
          <NoDate posts={undated} accounts={accounts} onOpen={onOpen} canEdit={canEdit} />
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {dragging && (
          <div className="w-44 rotate-1 rounded-md border bg-background p-1.5 text-xs shadow-lg">
            <span className="line-clamp-2 text-foreground">{firstLine(dragging)}</span>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  )
}

/** Hours the shop's posts did best at over 30 days, as weekday (1 = Monday) and hour: the top quarter of slots. */
function useBestHours() {
  const { data } = useQuery(postInsightsQuery('30d'))
  const best = new Set<string>()
  if (!data) return best
  const values = data.bestTimes.flat().filter((v): v is number => v !== null)
  if (values.length < 4) return best
  const cut = [...values].sort((a, b) => b - a)[Math.max(0, Math.floor(values.length / 4) - 1)] ?? Infinity
  data.bestTimes.forEach((row, d) => {
    row.forEach((v, b) => {
      if (v === null || v < cut) return
      const from = data.hourBlocks[b] ?? 0
      const to = data.hourBlocks[b + 1] ?? 24
      for (let h = from; h < to; h++) best.add(`${d + 1}:${h}`)
    })
  })
  return best
}

function WeekGrid({
  posts,
  accounts,
  start,
  onOpen,
  canEdit,
}: {
  posts: Post[]
  accounts: PostAccount[]
  start: Date
  onOpen: Props['onOpen']
  canEdit: boolean
}) {
  const days = eachDayOfInterval({ start, end: addDays(start, 6) })
  const best = useBestHours()
  const now = new Date()
  const scrollTo = (el: HTMLDivElement | null) => {
    if (el && !el.dataset.scrolled) {
      el.dataset.scrolled = '1'
      el.scrollTop = (8 - FIRST_HOUR) * HOUR_PX
    }
  }
  return (
    <div className="overflow-hidden rounded-xl border">
      <div className="overflow-x-auto">
        <div className="min-w-[720px]">
          <div className="grid grid-cols-[52px_repeat(7,minmax(0,1fr))] border-b">
            <span />
            {days.map((d) => (
              <div key={d.toISOString()} className="flex flex-col items-center gap-0.5 border-s py-2">
                <span
                  className={cn(
                    'text-[11px] font-medium tracking-wide text-muted-foreground uppercase',
                    isToday(d) && 'text-primary',
                  )}
                >
                  {format(d, 'EEE')}
                </span>
                <span
                  className={cn(
                    'flex size-7 items-center justify-center rounded-full text-sm tabular-nums',
                    isToday(d) ? 'bg-primary font-semibold text-primary-foreground' : 'text-foreground',
                  )}
                >
                  {format(d, 'd')}
                </span>
              </div>
            ))}
          </div>
          <div ref={scrollTo} className="max-h-[560px] overflow-y-auto">
            <div className="relative grid grid-cols-[52px_repeat(7,minmax(0,1fr))]">
              <div className="relative">
                {HOURS.map((h) => (
                  <span
                    key={h}
                    className="absolute end-2 -translate-y-1/2 text-[11px] text-muted-foreground tabular-nums"
                    style={{ top: (h - FIRST_HOUR) * HOUR_PX }}
                  >
                    {h === FIRST_HOUR ? '' : format(setHours(new Date(), h), 'h a')}
                  </span>
                ))}
              </div>
              {days.map((d) => {
                const list = posts
                  .filter((p) => {
                    const when = at(p)
                    return when && isSameDay(when, d) && when.getHours() >= FIRST_HOUR
                  })
                  .sort((a, b) => (at(a)?.getTime() ?? 0) - (at(b)?.getTime() ?? 0))
                return (
                  <div key={d.toISOString()} className="relative border-s" style={{ height: HOURS.length * HOUR_PX }}>
                    {HOURS.map((h) => (
                      <HourSlot
                        key={h}
                        at={setHours(startOfDay(d), h)}
                        best={best.has(`${getISODay(d)}:${h}`)}
                        canEdit={canEdit}
                        onOpen={onOpen}
                      />
                    ))}
                    {isToday(d) && now.getHours() >= FIRST_HOUR && (
                      <div
                        aria-hidden
                        className="pointer-events-none absolute inset-x-0 z-20 h-0.5 bg-primary"
                        style={{ top: (now.getHours() - FIRST_HOUR + now.getMinutes() / 60) * HOUR_PX }}
                      >
                        <span className="absolute -start-1 -top-1 size-2.5 rounded-full bg-primary" />
                      </div>
                    )}
                    {list.map((p) => {
                      const when = at(p) as Date
                      // Posts in the same hour sit side by side.
                      const same = list.filter((q) => (at(q) as Date).getHours() === when.getHours())
                      const index = same.indexOf(p)
                      return (
                        <PostChip
                          key={p.id}
                          post={p}
                          accounts={accounts}
                          onOpen={onOpen}
                          canEdit={canEdit}
                          style={{
                            top: (when.getHours() - FIRST_HOUR + when.getMinutes() / 60) * HOUR_PX + 1,
                            height: HOUR_PX - 4,
                            left: `calc(${(index / same.length) * 100}% + 2px)`,
                            width: `calc(${100 / same.length}% - 4px)`,
                          }}
                        />
                      )
                    })}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function HourSlot({
  at: when,
  best,
  canEdit,
  onOpen,
}: {
  at: Date
  best: boolean
  canEdit: boolean
  onOpen: Props['onOpen']
}) {
  const past = isBefore(addHours(when, 1), new Date())
  const { setNodeRef, isOver } = useDroppable({ id: `slot-${when.toISOString()}`, data: { at: when }, disabled: past })
  return (
    <div
      ref={setNodeRef}
      data-slot={format(when, "yyyy-MM-dd'T'HH")}
      className={cn(
        'group/slot relative border-t border-border/60',
        best && !past && 'bg-primary/[0.06]',
        past && 'bg-muted/30',
        isOver && 'bg-primary/15',
      )}
      style={{ height: HOUR_PX }}
    >
      {canEdit && !past && (
        <button
          type="button"
          aria-label={`New post ${format(when, 'EEE d MMM, h a')}`}
          onClick={() => onOpen(undefined, when)}
          className="absolute inset-0 hidden items-start justify-end p-1 text-muted-foreground group-hover/slot:flex focus-visible:flex"
        >
          <Plus className="size-3.5" />
        </button>
      )}
    </div>
  )
}

const addHours = (d: Date, n: number) => new Date(d.getTime() + n * 3_600_000)

/** One post on the calendar: its time and state; drag it to move it, click to open it. */
function PostChip({
  post,
  accounts,
  onOpen,
  canEdit,
  style,
  compact,
}: {
  post: Post
  accounts: PostAccount[]
  onOpen: Props['onOpen']
  canEdit: boolean
  style?: React.CSSProperties
  compact?: boolean
}) {
  const can = canEdit && movable(post)
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: post.id, disabled: !can })
  const when = at(post)
  const channel = accounts.find((a) => post.accountIds.includes(a.accountId))?.channel
  const state =
    post.status === 'approval'
      ? 'Needs your OK'
      : post.status === 'failed'
        ? 'Failed'
        : post.status === 'posted'
          ? 'Posted'
          : post.status === 'draft'
            ? 'Draft'
            : ''
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...(can ? listeners : {})}
      {...(can ? attributes : {})}
      onClick={() => onOpen(post.id)}
      aria-label={`${firstLine(post)}${state ? `, ${state}` : ''}${can ? '. Drag to move' : ''}`}
      className={cn(
        'z-10 flex min-w-0 items-start gap-1.5 overflow-hidden rounded-md border border-s-[3px] p-1 text-start text-[11px] leading-tight transition-shadow hover:shadow-sm',
        !compact && 'absolute',
        post.status === 'posted' && 'bg-muted/70 text-muted-foreground',
        post.status === 'scheduled' && 'bg-background',
        post.status === 'draft' && 'border-dashed bg-background',
        post.status === 'approval' && 'border-dashed border-ai/50 bg-ai-soft',
        post.status === 'failed' && 'border-destructive/50 bg-destructive/5',
        can && 'cursor-grab active:cursor-grabbing',
        isDragging && 'opacity-40',
      )}
      style={{ ...style, borderInlineStartColor: channel ? CHANNEL_BORDER[channel] : undefined }}
    >
      {!compact && <Thumb post={post} className="size-7 rounded" />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn('truncate', post.status === 'approval' ? 'text-ai' : 'text-muted-foreground')}>
          {when ? format(when, 'h:mm a').toLowerCase() : ''}
          {state && ` · ${state}`}
        </span>
        <span className="truncate text-foreground">{firstLine(post)}</span>
      </span>
      {compact && <AccountMarks post={post} accounts={accounts} />}
    </button>
  )
}

/** Each app's colour on the edge of its posts, the same as its icon. */
const CHANNEL_BORDER = {
  facebook: '#0866FF',
  instagram: '#DD2A7B',
  telegram: '#26A5E4',
  threads: 'var(--foreground)',
  x: 'var(--foreground)',
  pinterest: '#E60023',
} as const

function MonthGrid({
  posts,
  accounts,
  month,
  onOpen,
  canEdit,
}: {
  posts: Post[]
  accounts: PostAccount[]
  month: Date
  onOpen: Props['onOpen']
  canEdit: boolean
}) {
  const days = eachDayOfInterval({ start: startOfWeek(month), end: endOfWeek(endOfMonth(month)) })
  return (
    <div className="overflow-hidden rounded-xl border">
      <div className="grid grid-cols-7 border-b bg-muted/40 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        {days.slice(0, 7).map((d) => (
          <span key={d.toISOString()} className="px-2 py-1.5">
            {format(d, 'EEE')}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d, i) => (
          <MonthDay
            key={d.toISOString()}
            day={d}
            inMonth={isSameMonth(d, month)}
            lastInRow={i % 7 === 6}
            posts={posts.filter((p) => {
              const when = at(p)
              return when && isSameDay(when, d)
            })}
            accounts={accounts}
            onOpen={onOpen}
            canEdit={canEdit}
          />
        ))}
      </div>
    </div>
  )
}

function MonthDay({
  day,
  inMonth,
  lastInRow,
  posts,
  accounts,
  onOpen,
  canEdit,
}: {
  day: Date
  inMonth: boolean
  lastInRow: boolean
  posts: Post[]
  accounts: PostAccount[]
  onOpen: Props['onOpen']
  canEdit: boolean
}) {
  const past = isBefore(day, startOfDay(new Date()))
  const { setNodeRef, isOver } = useDroppable({ id: `day-${day.toISOString()}`, data: { at: day }, disabled: past })
  const list = [...posts].sort((a, b) => (at(a)?.getTime() ?? 0) - (at(b)?.getTime() ?? 0))
  return (
    <div
      ref={setNodeRef}
      className={cn(
        'group relative flex min-h-28 flex-col gap-1 border-b p-1.5',
        !lastInRow && 'border-e',
        !inMonth && 'bg-muted/30',
        isOver && 'bg-primary/10',
      )}
    >
      <div className="flex items-center justify-between">
        <span
          className={cn(
            'flex size-6 items-center justify-center rounded-full text-xs tabular-nums',
            isToday(day) ? 'bg-primary font-semibold text-primary-foreground' : 'text-muted-foreground',
          )}
        >
          {format(day, 'd')}
        </span>
        {canEdit && !past && (
          <button
            type="button"
            aria-label={`New post on ${format(day, 'd MMMM')}`}
            onClick={() => onOpen(undefined, setHours(day, 18))}
            className="hidden size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground group-hover:flex focus-visible:flex"
          >
            <Plus className="size-3.5" />
          </button>
        )}
      </div>
      {list.slice(0, 3).map((p) => (
        <PostChip key={p.id} post={p} accounts={accounts} onOpen={onOpen} canEdit={canEdit} compact />
      ))}
      {list.length > 3 && <span className="px-1 text-[11px] text-muted-foreground">+{list.length - 3} more</span>}
    </div>
  )
}

/** Drafts and ideas with no time yet: drag one onto the calendar to give it a time. */
function NoDate({
  posts,
  accounts,
  onOpen,
  canEdit,
}: {
  posts: Post[]
  accounts: PostAccount[]
  onOpen: Props['onOpen']
  canEdit: boolean
}) {
  return (
    <aside aria-label="No date" className="flex shrink-0 flex-col gap-2 rounded-xl border p-3 @min-[900px]/posts:w-60">
      <h3 className="flex items-center justify-between text-xs font-medium text-muted-foreground">
        No date
        <span className="rounded-full bg-muted px-1.5 tabular-nums">{posts.length}</span>
      </h3>
      {posts.length ? (
        <>
          {posts.map((p) => (
            <NoDateCard key={p.id} post={p} accounts={accounts} onOpen={onOpen} canEdit={canEdit} />
          ))}
          {canEdit && <p className="text-[11px] text-muted-foreground">Drag onto a time to schedule</p>}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">Drafts and ideas without a time show here.</p>
      )}
    </aside>
  )
}

function NoDateCard({
  post,
  accounts,
  onOpen,
  canEdit,
}: {
  post: Post
  accounts: PostAccount[]
  onOpen: Props['onOpen']
  canEdit: boolean
}) {
  const can = canEdit && movable(post)
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: post.id, disabled: !can })
  const kind: ReactNode = isIdea(post) ? (
    <span className="flex items-center gap-1 text-ai">
      <Bot className="size-3" />
      Idea
    </span>
  ) : post.status === 'approval' ? (
    <span className="text-ai">Needs your OK</span>
  ) : (
    'Draft'
  )
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...(can ? listeners : {})}
      {...(can ? attributes : {})}
      onClick={() => onOpen(post.id)}
      className={cn(
        'flex flex-col gap-1 rounded-lg border bg-background p-2 text-start transition-shadow hover:shadow-sm',
        can && 'cursor-grab active:cursor-grabbing',
        isDragging && 'opacity-40',
      )}
    >
      <span className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        {kind}
        <AccountMarks post={post} accounts={accounts} />
      </span>
      <span className="line-clamp-2 text-xs text-foreground">{firstLine(post)}</span>
      {post.note && <span className="line-clamp-1 text-[11px] text-muted-foreground">{post.note}</span>}
    </button>
  )
}
