import type { Post, PostAccount } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isBefore,
  isSameDay,
  isSameMonth,
  isToday,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from 'date-fns'
import { ChevronLeft, ChevronRight, Heart, Images, MessageCircle, Plus, Sparkles, Type } from 'lucide-react'
import { useState } from 'react'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { postsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { CHANNEL_ICON, CHANNEL_TINT, PostComposer, whenLabel } from './composer'

const at = (p: Post) => (p.scheduledAt ? new Date(p.scheduledAt) : null)
const firstLine = (p: Post) =>
  p.caption
    .split('\n')
    .find((l) => l.trim())
    ?.trim() ||
  p.products[0]?.name ||
  'Photo post'

/**
 * Posts for the shop's Facebook Page, Instagram and Telegram channels: what needs the owner (the AI's posts to approve, ones that
 * failed), what's coming, drafts, and how recent posts did. A list by default, a month calendar as the other view.
 */
export function Posts() {
  const ability = useAbility()
  const canEdit = ability.can('update', 'Workspace')
  const search = useSearch({ from: '/_authenticated/posts/' })
  const navigate = useNavigate({ from: '/posts/' })
  const { data, isPending } = useQuery(postsQuery)
  const posts = data?.posts ?? []
  const accounts = data?.accounts ?? []
  const [newDay, setNewDay] = useState<Date | undefined>()

  const open = (post?: string, day?: Date) => {
    setNewDay(day)
    void navigate({ search: (s) => ({ ...s, post: post ?? 'new' }) })
  }
  const close = () => void navigate({ search: (s) => ({ ...s, post: undefined }) })
  const opened = search.post && search.post !== 'new' ? posts.find((p) => p.id === search.post) : undefined
  const calendar = search.view === 'calendar'

  return (
    <div className="@container/posts flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Posts"
        description="Posts for your Facebook Page, Instagram and Telegram. The AI’s posts wait for your OK."
        actions={
          <>
            <fieldset aria-label="View" className="flex rounded-lg bg-muted p-0.5 text-xs">
              {(['list', 'calendar'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={calendar === (v === 'calendar')}
                  onClick={() =>
                    void navigate({ search: (s) => ({ ...s, view: v === 'calendar' ? 'calendar' : undefined }) })
                  }
                  className={cn(
                    'rounded-md px-2.5 py-1 text-muted-foreground hover:text-foreground',
                    calendar === (v === 'calendar') && 'bg-background text-foreground shadow-xs',
                  )}
                >
                  {v === 'list' ? 'List' : 'Calendar'}
                </button>
              ))}
            </fieldset>
            {canEdit && accounts.length > 0 && (
              <Button onClick={() => open()} className="max-md:h-10">
                <Plus data-icon="inline-start" />
                New post
              </Button>
            )}
          </>
        }
      />

      {isPending ? (
        <div className="flex flex-col gap-2 px-4 py-2 md:px-6">
          <Skeleton className="h-14 rounded-lg" />
          <Skeleton className="h-14 rounded-lg" />
          <Skeleton className="h-14 rounded-lg" />
        </div>
      ) : !accounts.length && !posts.length ? (
        <Empty
          title="Connect an account to post"
          text="Your Facebook Page or Instagram from chats, or a Telegram channel where your bot is an admin."
          action={
            <Button asChild>
              <Link to="/settings/channels">Connect</Link>
            </Button>
          }
        />
      ) : calendar ? (
        <MonthView posts={posts} accounts={accounts} onOpen={open} canEdit={canEdit} />
      ) : !posts.length ? (
        <Empty
          title="No posts yet"
          text="Add photos or pick products, and the AI writes the post."
          action={
            canEdit && (
              <Button onClick={() => open()}>
                <Plus data-icon="inline-start" />
                New post
              </Button>
            )
          }
        />
      ) : (
        <ListView posts={posts} accounts={accounts} onOpen={open} />
      )}

      <PostComposer
        post={opened}
        day={newDay}
        open={Boolean(search.post) && (search.post === 'new' || Boolean(opened))}
        onClose={close}
      />
    </div>
  )
}

function Empty({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) {
  return (
    <div className="mx-4 my-1 flex flex-col items-center gap-4 rounded-[14px] border border-dashed px-6 pt-14 pb-12 text-center md:mx-6">
      <span className="flex size-12 items-center justify-center rounded-xl bg-muted">
        <Images className="size-6" />
      </span>
      <div className="flex max-w-100 flex-col gap-1.5">
        <span className="text-base font-semibold text-foreground">{title}</span>
        <span className="text-pretty text-muted-foreground">{text}</span>
      </div>
      {action}
    </div>
  )
}

function dayLabel(date: Date) {
  if (isToday(date)) return 'Today'
  if (isSameDay(date, new Date(Date.now() + 86_400_000))) return 'Tomorrow'
  return format(date, 'EEEE d MMMM')
}

function ListView({
  posts,
  accounts,
  onOpen,
}: {
  posts: Post[]
  accounts: PostAccount[]
  onOpen: (id: string) => void
}) {
  const needs = posts.filter((p) => p.status === 'approval' || p.status === 'failed')
  const upcoming = posts
    .filter((p) => p.status === 'scheduled' || p.status === 'publishing')
    .sort((a, b) => (at(a)?.getTime() ?? 0) - (at(b)?.getTime() ?? 0))
  const drafts = posts.filter((p) => p.status === 'draft')
  const posted = posts.filter((p) => p.status === 'posted')
  const byDay = new Map<string, Post[]>()
  for (const p of upcoming) {
    const key = format(at(p) ?? new Date(), 'yyyy-MM-dd')
    byDay.set(key, [...(byDay.get(key) ?? []), p])
  }

  return (
    <div className="flex flex-col gap-6 px-4 pt-1 pb-8 md:px-6">
      {needs.length > 0 && (
        <Group label="Needs you" count={needs.length}>
          {needs.map((p) => (
            <PostRow key={p.id} post={p} accounts={accounts} onOpen={onOpen} />
          ))}
        </Group>
      )}
      {upcoming.length > 0 && (
        <Group label="Upcoming">
          {[...byDay.entries()].map(([key, list]) => (
            <div key={key} className="contents">
              <li className="bg-muted/40 px-3.5 py-1.5 text-xs font-medium text-muted-foreground">
                {dayLabel(at(list[0] as Post) ?? new Date())}
              </li>
              {list.map((p) => (
                <PostRow key={p.id} post={p} accounts={accounts} onOpen={onOpen} timeOnly />
              ))}
            </div>
          ))}
        </Group>
      )}
      {drafts.length > 0 && (
        <Group label="Drafts">
          {drafts.map((p) => (
            <PostRow key={p.id} post={p} accounts={accounts} onOpen={onOpen} />
          ))}
        </Group>
      )}
      {posted.length > 0 && (
        <Group label="Posted">
          {posted.map((p) => (
            <PostRow key={p.id} post={p} accounts={accounts} onOpen={onOpen} />
          ))}
        </Group>
      )}
    </div>
  )
}

function Group({ label, count, children }: { label: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {label}
        {count !== undefined && <span className="rounded-full bg-muted px-1.5 tabular-nums">{count}</span>}
      </h2>
      <ul className="flex flex-col divide-y overflow-hidden rounded-xl border">{children}</ul>
    </section>
  )
}

function Thumb({ post, className }: { post: Post; className?: string }) {
  return post.images[0] ? (
    <span className={cn('relative shrink-0 overflow-hidden rounded-md bg-muted', className)}>
      <img src={post.images[0]} alt="" className="size-full object-cover" />
      {post.images.length > 1 && (
        <span className="absolute end-0.5 bottom-0.5 rounded bg-black/60 px-1 text-[9px] font-medium text-white tabular-nums">
          {post.images.length}
        </span>
      )}
    </span>
  ) : (
    <span
      className={cn('flex shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground', className)}
    >
      <Type className="size-4" />
    </span>
  )
}

function AccountMarks({ post, accounts }: { post: Post; accounts: PostAccount[] }) {
  const channels = [
    ...new Set(post.accountIds.flatMap((id) => accounts.find((a) => a.accountId === id)?.channel ?? [])),
  ]
  return (
    <span className="flex items-center gap-1">
      {channels.map((c) => {
        const Icon = CHANNEL_ICON[c]
        return <Icon key={c} className={cn('size-3.5', CHANNEL_TINT[c])} />
      })}
    </span>
  )
}

const totals = (p: Post) =>
  p.results.reduce(
    (t, r) => ({ likes: t.likes + (r.stats?.likes ?? 0), comments: t.comments + (r.stats?.comments ?? 0) }),
    {
      likes: 0,
      comments: 0,
    },
  )

function PostRow({
  post,
  accounts,
  onOpen,
  timeOnly,
}: {
  post: Post
  accounts: PostAccount[]
  onOpen: (id: string) => void
  timeOnly?: boolean
}) {
  const when = at(post)
  const missed = post.status === 'approval' && when && isBefore(when, new Date())
  const t = totals(post)
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(post.id)}
        className="flex w-full items-center gap-3 px-3.5 py-2.5 text-start transition-colors hover:bg-accent/50"
      >
        <Thumb post={post} className="size-11" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate font-medium text-foreground">{firstLine(post)}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <AccountMarks post={post} accounts={accounts} />
            {post.source === 'ai' && (
              <span className="flex items-center gap-1 text-ai">
                <Sparkles className="size-3" />
                AI
              </span>
            )}
            {post.status === 'approval' && post.note && <span className="truncate">{post.note}</span>}
            {post.status === 'failed' && (
              <span className="truncate text-destructive">
                {post.results.find((r) => r.error)?.error ?? 'Didn’t go out'}
              </span>
            )}
          </span>
        </span>
        <span className="hidden shrink-0 text-xs text-muted-foreground tabular-nums @min-[560px]/posts:block">
          {missed
            ? 'Time passed'
            : when
              ? timeOnly
                ? format(when, 'h:mm a').toLowerCase()
                : whenLabel(when)
              : post.status === 'approval'
                ? 'When you approve'
                : ''}
        </span>
        <span className="flex w-24 shrink-0 justify-end">
          {post.status === 'posted' ? (
            <span className="flex items-center gap-2.5 text-xs text-muted-foreground tabular-nums">
              <span className="flex items-center gap-1">
                <Heart className="size-3.5" />
                {t.likes}
              </span>
              <span className="flex items-center gap-1">
                <MessageCircle className="size-3.5" />
                {t.comments}
              </span>
            </span>
          ) : (
            <StatusChip post={post} />
          )}
        </span>
      </button>
    </li>
  )
}

const CHIP: Record<Post['status'], { label: string; className: string }> = {
  approval: { label: 'Review', className: 'bg-ai-soft text-ai' },
  failed: { label: 'Failed', className: 'bg-destructive/10 text-destructive' },
  scheduled: { label: 'Scheduled', className: 'bg-muted text-muted-foreground' },
  publishing: { label: 'Posting…', className: 'bg-muted text-muted-foreground' },
  draft: { label: 'Draft', className: 'bg-muted text-muted-foreground' },
  posted: { label: 'Posted', className: 'bg-success/15 text-success-foreground' },
}

function StatusChip({ post }: { post: Post }) {
  const chip = CHIP[post.status]
  return <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', chip.className)}>{chip.label}</span>
}

function MonthView({
  posts,
  accounts,
  onOpen,
  canEdit,
}: {
  posts: Post[]
  accounts: PostAccount[]
  onOpen: (id?: string, day?: Date) => void
  canEdit: boolean
}) {
  const [month, setMonth] = useState(() => startOfMonth(new Date()))
  const days = eachDayOfInterval({ start: startOfWeek(month), end: endOfWeek(endOfMonth(month)) })
  const dated = posts.filter((p) => at(p))
  const undated = posts.filter((p) => !at(p) && (p.status === 'draft' || p.status === 'approval'))

  return (
    <div className="flex flex-col gap-3 px-4 pt-1 pb-8 md:px-6">
      <div className="flex items-center gap-1">
        <h2 className="me-2 text-sm font-semibold text-foreground">{format(month, 'MMMM yyyy')}</h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Previous month"
          onClick={() => setMonth((m) => addMonths(m, -1))}
        >
          <ChevronLeft />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Next month" onClick={() => setMonth((m) => addMonths(m, 1))}>
          <ChevronRight />
        </Button>
        {!isSameMonth(month, new Date()) && (
          <Button variant="ghost" size="sm" onClick={() => setMonth(startOfMonth(new Date()))}>
            Today
          </Button>
        )}
      </div>
      <div className="overflow-hidden rounded-xl border">
        <div className="grid grid-cols-7 border-b bg-muted/40 text-xs text-muted-foreground">
          {days.slice(0, 7).map((d) => (
            <span key={d.toISOString()} className="px-2 py-1.5">
              {format(d, 'EEE')}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {days.map((d, i) => {
            const list = dated.filter((p) => isSameDay(at(p) as Date, d))
            const past = isBefore(d, startOfDay(new Date()))
            return (
              <div
                key={d.toISOString()}
                className={cn(
                  'group relative flex min-h-24 flex-col gap-1 border-b p-1.5 @max-[640px]/posts:min-h-16',
                  i % 7 !== 6 && 'border-e',
                  !isSameMonth(d, month) && 'bg-muted/30',
                )}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={cn(
                      'flex size-6 items-center justify-center rounded-full text-xs tabular-nums',
                      isToday(d) ? 'bg-primary font-semibold text-primary-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {format(d, 'd')}
                  </span>
                  {canEdit && !past && accounts.length > 0 && (
                    <button
                      type="button"
                      aria-label={`New post on ${format(d, 'd MMMM')}`}
                      onClick={() => onOpen(undefined, d)}
                      className="hidden size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground group-hover:flex focus-visible:flex"
                    >
                      <Plus className="size-3.5" />
                    </button>
                  )}
                </div>
                {list.slice(0, 3).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onOpen(p.id)}
                    className={cn(
                      'flex items-center gap-1.5 rounded-md border bg-background p-0.5 pe-1.5 text-start text-[11px] hover:border-foreground/25',
                      p.status === 'approval' && 'border-ai/40',
                      p.status === 'failed' && 'border-destructive/40',
                    )}
                  >
                    <Thumb post={p} className="size-6 rounded" />
                    <span className="min-w-0 flex-1 truncate @max-[640px]/posts:hidden">
                      {format(at(p) as Date, 'h:mm a').toLowerCase()}
                    </span>
                    <span className="@max-[640px]/posts:hidden">
                      <AccountMarks post={p} accounts={accounts} />
                    </span>
                  </button>
                ))}
                {list.length > 3 && (
                  <span className="px-1 text-[11px] text-muted-foreground">+{list.length - 3} more</span>
                )}
              </div>
            )
          })}
        </div>
      </div>
      {undated.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-medium text-muted-foreground">No time yet</h2>
          <ul className="flex flex-col divide-y overflow-hidden rounded-xl border">
            {undated.map((p) => (
              <PostRow key={p.id} post={p} accounts={accounts} onOpen={(id) => onOpen(id)} />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
