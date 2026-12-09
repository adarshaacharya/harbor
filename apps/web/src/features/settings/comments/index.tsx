import type { CommentRule } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { MessageSquareReply, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { channelMeta } from '@/features/inbox/channel'
import { useAbility } from '@/hooks/use-ability'
import { commentRulesQuery, deleteCommentRule, inboxesQuery, recentCommentsQuery, saveCommentRule } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'
import { RuleDialog, ruleBody } from './rule-dialog'

const channelLabel = (channel: CommentRule['channel']) =>
  channel === 'instagram' ? 'Instagram' : channel === 'messenger' ? 'Facebook' : 'Instagram and Facebook'

export function SettingsComments() {
  const { data: rules = [], isPending } = useQuery(commentRulesQuery)
  const { data: inboxes = [] } = useQuery(inboxesQuery)
  const canEdit = useAbility().can('update', 'Workspace')
  const [editing, setEditing] = useState<CommentRule | 'new' | null>(null)
  const connected = inboxes.some((i) => i.channel === 'instagram' || i.channel === 'messenger')

  return (
    <ContentSection
      title="Comment replies"
      desc="When someone comments a keyword like “price” on your Instagram or Facebook post, send them a private message automatically."
      action={
        canEdit && (
          <Button onClick={() => setEditing('new')} className="max-md:h-10">
            <Plus data-icon="inline-start" />
            New rule
          </Button>
        )
      }
    >
      {!connected && (
        <p className="rounded-[10px] border border-warning/40 bg-warning/10 px-3.5 py-3 text-warning-foreground">
          Connect Instagram or Messenger in{' '}
          <Link to="/settings/channels" className="font-medium underline underline-offset-2">
            Channels
          </Link>{' '}
          first, and subscribe your Meta app to the <code className="text-xs">comments</code> (Instagram) and{' '}
          <code className="text-xs">feed</code> (Facebook Page) webhook fields.
        </p>
      )}

      {isPending && <Skeleton className="h-40" />}
      {!isPending && rules.length === 0 && (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center">
          <span className="flex size-11 items-center justify-center rounded-xl bg-muted">
            <MessageSquareReply className="size-5" />
          </span>
          <div className="flex max-w-96 flex-col gap-1">
            <span className="font-semibold text-foreground">Turn comments into chats</span>
            <span className="text-muted-foreground">
              People who comment “price” or “PM” get the details in their inbox, and the AI carries on the chat when
              they reply.
            </span>
          </div>
          {canEdit && (
            <Button variant="outline" size="sm" onClick={() => setEditing('new')}>
              <Plus data-icon="inline-start" />
              Create your first rule
            </Button>
          )}
        </div>
      )}
      {rules.length > 0 && (
        <SettingsBox>
          {rules.map((rule) => (
            <RuleRow key={rule.id} rule={rule} canEdit={canEdit} onEdit={() => setEditing(rule)} />
          ))}
        </SettingsBox>
      )}

      <RecentComments />
      <RuleDialog
        rule={editing === 'new' ? null : editing}
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
      />
    </ContentSection>
  )
}

function RuleRow({ rule, canEdit, onEdit }: { rule: CommentRule; canEdit: boolean; onEdit: () => void }) {
  const queryClient = useQueryClient()
  const refetch = () => void queryClient.invalidateQueries({ queryKey: commentRulesQuery.queryKey })
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => saveCommentRule({ ...ruleBody(rule), enabled }, rule.id),
    onSuccess: refetch,
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: () => deleteCommentRule(rule.id),
    onSuccess: () => {
      toast.success(`Deleted ${rule.name}`)
      refetch()
    },
  })
  const enabled = toggle.isPending ? Boolean(toggle.variables) : rule.enabled

  return (
    <div className={cn('flex items-start gap-3 border-b px-4 py-3.5 last:border-b-0', !enabled && 'bg-muted/40')}>
      {rule.postImage ? (
        <img src={rule.postImage} alt="" className="size-11 shrink-0 rounded-lg border object-cover" />
      ) : (
        <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-muted text-[10px] leading-tight font-medium text-muted-foreground">
          All
          <br />
          posts
        </span>
      )}
      <button
        type="button"
        onClick={onEdit}
        disabled={!canEdit}
        className="flex min-w-0 flex-1 flex-col gap-1 text-start"
      >
        <span className="flex items-center gap-2">
          <span className={cn('truncate font-medium', enabled ? 'text-foreground' : 'text-muted-foreground')}>
            {rule.name}
          </span>
          {rule.replyMode === 'ai' && (
            <span className="inline-flex h-4.5 shrink-0 items-center rounded-[5px] bg-muted px-1.5 text-[11px] font-medium text-muted-foreground">
              AI writes it
            </span>
          )}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {channelLabel(rule.channel)} ·{' '}
          {[...rule.keywords.map((k) => `“${k}”`), ...(rule.meaning ? [`comments that ${rule.meaning}`] : [])].join(
            ', ',
          ) || 'any comment'}
          {rule.postCaption ? ` · ${rule.postCaption}` : ''}
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {rule.stats.matched} matched · {rule.stats.sent} DMs sent · {rule.stats.replied} replied
        </span>
      </button>
      <Switch
        aria-label={`Use ${rule.name}`}
        checked={enabled}
        disabled={!canEdit || toggle.isPending}
        onCheckedChange={(on) => toggle.mutate(on)}
      />
      {canEdit && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Actions for ${rule.name}`}
              className="size-7 text-muted-foreground"
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onEdit}>
              <Pencil />
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => remove.mutate()}>
              <Trash2 />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

const statusStyle = {
  sent: 'bg-success/12 text-success-foreground',
  failed: 'bg-destructive/10 text-destructive',
  skipped: 'bg-muted text-muted-foreground',
  held: 'bg-warning/15 text-warning-foreground',
  team: 'bg-muted text-muted-foreground',
} as const

const STATUS_WORDS = {
  sent: 'DM sent',
  failed: 'Not sent',
  skipped: 'No DM',
  held: 'Waiting for OK',
  team: 'With team',
} as const

function RecentComments() {
  const { data: comments = [] } = useQuery(recentCommentsQuery)
  if (comments.length === 0) return null
  return (
    <section className="flex flex-col gap-3">
      <h3 className="font-semibold text-foreground">Recent comments</h3>
      <SettingsBox>
        {comments.map((c) => {
          const meta = channelMeta[c.channel]
          return (
            <div key={c.id} className="flex items-start gap-3 border-b px-4 py-3 last:border-b-0">
              <span
                className={cn(
                  'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md [&_svg]:size-3.5',
                  meta.className,
                )}
              >
                <meta.icon strokeWidth={2.4} />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{c.fromName ?? 'Someone'}</span> ·{' '}
                  {formatDistanceToNowStrict(new Date(c.createdAt), { addSuffix: true })}
                  {c.ruleName && ` · ${c.ruleName}`}
                </span>
                <span className="break-words text-foreground">{c.text || '(no text)'}</span>
                {c.dmError && c.dmStatus !== 'sent' && (
                  <span
                    className={cn('text-xs', c.dmStatus === 'failed' ? 'text-destructive' : 'text-muted-foreground')}
                  >
                    {c.dmError}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', statusStyle[c.dmStatus])}>
                  {STATUS_WORDS[c.dmStatus]}
                </span>
                {c.conversationId && (
                  <Link
                    to="/inbox/$conversationId"
                    params={{ conversationId: c.conversationId }}
                    className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  >
                    Open chat
                  </Link>
                )}
              </div>
            </div>
          )
        })}
      </SettingsBox>
    </section>
  )
}
