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
import { SettingsBox } from '@/features/settings/components/content-section'
import { useAbility } from '@/hooks/use-ability'
import { commentRulesQuery, deleteCommentRule, inboxesQuery, saveCommentRule } from '@/lib/api'
import { cn } from '@/lib/utils'
import { RuleDialog, ruleBody } from './rule-dialog'

const channelLabel = (channel: CommentRule['channel']) =>
  channel === 'instagram' ? 'Instagram' : channel === 'messenger' ? 'Facebook' : 'Instagram and Facebook'

/**
 * Posts›Comments, above the comments themselves: rules that answer a keyword comment (“price”) with a private
 * message, so the chat carries on in the inbox.
 */
export function CommentRules() {
  const { data: rules = [], isPending } = useQuery(commentRulesQuery)
  const { data: inboxes = [] } = useQuery(inboxesQuery)
  const canEdit = useAbility().can('update', 'Workspace')
  const [editing, setEditing] = useState<CommentRule | 'new' | null>(null)
  const connected = inboxes.some((i) => i.channel === 'instagram' || i.channel === 'messenger')

  return (
    <section aria-labelledby="comment-rules" className="mx-4 flex flex-col gap-3 md:mx-6">
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id="comment-rules" className="font-semibold text-foreground">
            Auto replies
          </h2>
          <p className="text-muted-foreground">A keyword comment like “price” gets a private message.</p>
        </div>
        {canEdit && rules.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => setEditing('new')}>
            <Plus data-icon="inline-start" />
            New rule
          </Button>
        )}
      </div>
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

      <RuleDialog
        rule={editing === 'new' ? null : editing}
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
      />
    </section>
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
