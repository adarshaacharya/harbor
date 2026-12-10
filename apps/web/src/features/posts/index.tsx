import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { format, parseISO } from 'date-fns'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { MarketingSwitch } from '@/features/marketing/switch'
import { useAbility } from '@/hooks/use-ability'
import { postsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { PostAccounts } from './accounts'
import { PostCalendar } from './calendar'
import { CommentRules } from './comment-rules'
import { PostComments } from './comments'
import { PostComposer } from './composer'
import { PostInsightsView } from './insights'
import { defaultFilter, PostsList } from './list'
import { Empty, type PostTab } from './parts'

const TABS: { key: PostTab; label: string }[] = [
  { key: 'calendar', label: 'Calendar' },
  { key: 'posts', label: 'Posts' },
  { key: 'comments', label: 'Comments' },
  { key: 'insights', label: 'Insights' },
  { key: 'accounts', label: 'Accounts' },
]

/**
 * Posting for the shop's Facebook Page, Instagram and Telegram channels, in five tabs: a calendar to plan and move
 * posts, every post by what it needs, comments to answer or hide, how they did, and the accounts they go to. The AI's posts wait for the owner's
 * OK; the composer opens over any tab.
 */
export function Posts() {
  const ability = useAbility()
  const canEdit = ability.can('update', 'Workspace')
  const search = useSearch({ from: '/_authenticated/posts/' })
  const navigate = useNavigate({ from: '/posts/' })
  const { data, isPending } = useQuery(postsQuery)
  const posts = data?.posts ?? []
  const accounts = data?.accounts ?? []
  const [newAt, setNewAt] = useState<Date | undefined>()
  const tab = search.tab ?? 'calendar'
  const waiting = posts.filter((p) => p.status === 'approval').length

  const open = (post?: string, at?: Date) => {
    setNewAt(at)
    void navigate({ search: (s) => ({ ...s, post: post ?? 'new' }) })
  }
  const close = () => void navigate({ search: (s) => ({ ...s, post: undefined }) })
  const opened = search.post && search.post !== 'new' ? posts.find((p) => p.id === search.post) : undefined
  const date = search.date ? parseISO(search.date) : new Date()

  return (
    <div className="@container/posts flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px] *:shrink-0">
      <PageHeader
        title={<MarketingSwitch />}
        actions={
          canEdit &&
          accounts.length > 0 && (
            <Button onClick={() => open()} className="max-md:h-10">
              <Plus data-icon="inline-start" />
              New post
            </Button>
          )
        }
      />
      <nav aria-label="Posts" className="flex gap-0.5 overflow-x-auto px-4 pb-3 md:px-6">
        {TABS.map((t) => (
          <Link
            key={t.key}
            to="/posts"
            search={(s) => ({ ...s, tab: t.key === 'calendar' ? undefined : t.key, post: undefined })}
            aria-current={tab === t.key ? 'page' : undefined}
            className={cn(
              'flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
              tab === t.key && 'bg-accent font-medium text-foreground',
            )}
          >
            {t.label}
            {t.key === 'posts' && waiting > 0 && (
              <span className="rounded-full bg-ai-soft px-1.5 text-[11px] font-medium text-ai tabular-nums">
                {waiting}
              </span>
            )}
          </Link>
        ))}
      </nav>

      {isPending ? (
        <div className="flex flex-col gap-2 px-4 py-2 md:px-6">
          <Skeleton className="h-14 rounded-lg" />
          <Skeleton className="h-14 rounded-lg" />
          <Skeleton className="h-14 rounded-lg" />
        </div>
      ) : tab === 'accounts' ? (
        <PostAccounts accounts={accounts} />
      ) : !accounts.length && !posts.length ? (
        <Empty
          title="Connect an account to post"
          text="Your Facebook Page or Instagram from chats, or a Telegram channel where your bot is an admin."
          action={
            <Button asChild>
              <Link to="/posts" search={{ tab: 'accounts' }}>
                Add an account
              </Link>
            </Button>
          }
        />
      ) : tab === 'comments' ? (
        <div className="flex flex-col gap-6 pb-10">
          <CommentRules />
          <PostComments />
        </div>
      ) : tab === 'insights' ? (
        <PostInsightsView
          range={search.range ?? '7d'}
          onRange={(range) => void navigate({ search: (s) => ({ ...s, range: range === '7d' ? undefined : range }) })}
        />
      ) : tab === 'posts' ? (
        <PostsList
          posts={posts}
          accounts={accounts}
          filter={search.filter ?? defaultFilter(posts)}
          onFilter={(filter) => void navigate({ search: (s) => ({ ...s, filter }) })}
          onOpen={(id) => open(id)}
        />
      ) : (
        <PostCalendar
          posts={posts}
          accounts={accounts}
          view={search.view ?? 'week'}
          date={date}
          onView={(view) => void navigate({ search: (s) => ({ ...s, view: view === 'week' ? undefined : view }) })}
          onDate={(d) => void navigate({ search: (s) => ({ ...s, date: format(d, 'yyyy-MM-dd') }) })}
          onOpen={open}
          canEdit={canEdit}
        />
      )}

      <PostComposer
        post={opened}
        day={newAt}
        open={Boolean(search.post) && (search.post === 'new' || Boolean(opened))}
        onClose={close}
      />
    </div>
  )
}
