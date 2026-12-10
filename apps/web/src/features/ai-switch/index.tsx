import type { InboxItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { channelMeta } from '@/features/inbox/channel'
import { useAbility } from '@/hooks/use-ability'
import { aiSettingsQuery, inboxesQuery, updateAiSettings, updateInbox } from '@/lib/api'
import { cn } from '@/lib/utils'

type AiMode = 'off' | 'drafts' | 'auto'

const AI_MODES: Record<AiMode, { label: string; hint: string; done: string }> = {
  off: { label: 'Off', hint: 'Your team answers every message here', done: 'AI off' },
  drafts: { label: 'Drafts', hint: 'The AI writes each reply; a teammate sends it', done: 'AI drafts replies' },
  auto: { label: 'Auto', hint: 'The AI replies on its own', done: 'AI replies on its own' },
}

const modeOf = (inbox: InboxItem): AiMode => (!inbox.aiEnabled ? 'off' : inbox.aiDrafts ? 'drafts' : 'auto')

/**
 * The one place the AI is turned on or off: the top bar's "AI on" opens it. A switch for every channel at once (a
 * sale the team handles by hand), and Off · Drafts · Auto for each; elsewhere the mode is only shown.
 */
export function AiSwitch({ className }: { className?: string }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: inboxes = [] } = useQuery(inboxesQuery)
  const { data: ai } = useQuery(aiSettingsQuery)
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => updateAiSettings({ enabled }),
    onSuccess: (next) => {
      queryClient.setQueryData(aiSettingsQuery.queryKey, next)
      void queryClient.invalidateQueries({ queryKey: ['agents'] })
      void queryClient.invalidateQueries({ queryKey: ['ai-day'] })
      toast.success(next.enabled ? 'AI is back on' : 'AI paused on every channel')
    },
    onError: (err) => toast.error(err.message),
  })
  if (!ai || inboxes.length === 0) return null
  const on = toggle.isPending ? Boolean(toggle.variables) : ai.enabled
  // The master switch overrides each channel's mode.
  const answering = on ? inboxes.filter((i) => i.aiEnabled).length : 0
  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          'h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground',
          className,
        )}
      >
        <span
          className={cn('size-1.5 rounded-full', answering ? 'bg-success' : on ? 'bg-faint-foreground' : 'bg-warning')}
        />
        {answering ? 'AI on' : on ? 'AI off' : 'AI paused'}
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[min(340px,calc(100vw-24px))] gap-0 p-0 text-[13px]">
        <div className={cn('flex items-center gap-3 border-b px-4 py-3', !on && 'bg-warning/6')}>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium text-foreground">{on ? 'AI answers customers' : 'AI paused everywhere'}</span>
            <span className="text-xs text-muted-foreground">
              {on ? 'As each channel is set below.' : 'Your team answers every chat.'}
            </span>
          </span>
          <Switch
            aria-label="AI on"
            checked={on}
            disabled={!canEdit || toggle.isPending}
            onCheckedChange={(v) => toggle.mutate(v)}
          />
        </div>
        <ul className="flex flex-col divide-y">
          {inboxes.map((inbox) => {
            const meta = channelMeta[inbox.channel]
            return (
              <li key={inbox.id} className="flex items-center gap-2.5 px-4 py-2.5">
                <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-md', meta.className)}>
                  <meta.icon className="size-3.5" strokeWidth={2.2} />
                </span>
                <span className="min-w-0 flex-1 truncate text-foreground">{inbox.name || meta.label}</span>
                <AiModeSwitch inbox={inbox} paused={!on} />
              </li>
            )
          })}
        </ul>
        <Link
          to="/settings/channels"
          className="block border-t px-4 py-2.5 text-xs text-muted-foreground hover:text-foreground"
        >
          Add or manage channels
        </Link>
      </PopoverContent>
    </Popover>
  )
}

/** Off · Drafts · Auto for one channel: whether the sales agent answers there. */
function AiModeSwitch({ inbox, paused }: { inbox: InboxItem; paused?: boolean }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Inbox')
  const setMode = useMutation({
    mutationFn: (mode: AiMode) => updateInbox(inbox.id, { aiEnabled: mode !== 'off', aiDrafts: mode === 'drafts' }),
    onSuccess: (_saved, mode) => {
      toast.success(`${inbox.name}: ${AI_MODES[mode].done}`)
      void queryClient.invalidateQueries({ queryKey: ['inboxes'] })
      void queryClient.invalidateQueries({ queryKey: ['agents'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const mode: AiMode = setMode.isPending && setMode.variables ? setMode.variables : modeOf(inbox)
  return (
    <fieldset
      aria-label={`AI on ${channelMeta[inbox.channel].label} ${inbox.name}`}
      className={cn('flex shrink-0 rounded-lg bg-muted p-0.5', paused && 'opacity-50')}
    >
      {(Object.keys(AI_MODES) as AiMode[]).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          title={AI_MODES[m].hint}
          disabled={!canEdit || setMode.isPending}
          onClick={() => mode !== m && setMode.mutate(m)}
          className={cn(
            'h-6 rounded-md px-2 text-xs font-medium transition-colors',
            mode === m ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {AI_MODES[m].label}
        </button>
      ))}
    </fieldset>
  )
}

/** A channel's AI mode, shown where it isn't changed (Channels, the sales agent); "AI on" in the top bar changes it. */
export function AiModeLabel({ inbox, paused, className }: { inbox: InboxItem; paused?: boolean; className?: string }) {
  const mode = modeOf(inbox)
  return (
    <span
      title={paused ? 'Paused everywhere' : AI_MODES[mode].hint}
      className={cn(
        'rounded-md bg-muted px-2 py-0.5 text-xs font-medium',
        mode === 'off' || paused ? 'text-muted-foreground' : 'text-foreground',
        className,
      )}
    >
      AI: {paused ? 'Paused' : AI_MODES[mode].label}
    </span>
  )
}
