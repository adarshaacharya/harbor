import type { AiTool } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { Code } from 'lucide-react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Switch } from '@/components/ui/switch'
import { aiToolsQuery, saveAiTool } from '@/lib/api'
import { cn } from '@/lib/utils'
import { bodyOf } from './tool-dialog'

/** One of the shop's own APIs (or an app's tool): what it is, how it's going, and a switch. Click to edit. */
export function ToolRow({
  tool,
  canEdit,
  onEdit,
  icon,
}: {
  tool: AiTool
  canEdit: boolean
  onEdit: () => void
  icon?: ReactNode
}) {
  const queryClient = useQueryClient()
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => saveAiTool({ ...bodyOf(tool), enabled }, tool.id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: aiToolsQuery.queryKey }),
    onError: (err) => toast.error(err.message),
  })
  const enabled = toggle.isPending ? Boolean(toggle.variables) : tool.enabled
  const host = (() => {
    try {
      return new URL(tool.url.replace(/\{[^}]+\}/g, 'x')).hostname
    } catch {
      return tool.url
    }
  })()

  return (
    <div className={cn('flex items-start gap-3 border-b px-4 py-3.5 last:border-b-0', !enabled && 'bg-muted/40')}>
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        {icon ?? <Code className="size-4" />}
      </span>
      <button
        type="button"
        onClick={onEdit}
        disabled={!canEdit}
        className="flex min-w-0 flex-1 flex-col gap-0.5 text-start"
      >
        <span className="flex items-center gap-2">
          <span className={cn('truncate font-medium', enabled ? 'text-foreground' : 'text-muted-foreground')}>
            {tool.name}
          </span>
          <span
            className={cn(
              'shrink-0 rounded-full px-1.5 text-[10px] font-medium',
              tool.kind === 'action' ? 'bg-warning/15 text-warning-foreground' : 'bg-muted text-muted-foreground',
            )}
          >
            {tool.kind === 'action' ? 'asks first' : 'lookup'}
          </span>
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {tool.method} {host}
        </span>
        <span
          className={cn('text-xs tabular-nums', tool.stats.failed7d ? 'text-destructive' : 'text-muted-foreground')}
        >
          {tool.stats.calls7d
            ? `${tool.stats.calls7d} calls this week${tool.stats.failed7d ? ` · ${tool.stats.failed7d} failed` : ''} · last ${formatDistanceToNowStrict(new Date(tool.stats.lastAt ?? Date.now()), { addSuffix: true })}`
            : 'Not used yet'}
        </span>
      </button>
      <Switch
        aria-label={`Use ${tool.name}`}
        checked={enabled}
        disabled={!canEdit || toggle.isPending}
        onCheckedChange={(on) => toggle.mutate(on)}
      />
    </div>
  )
}
