import type { AiTool } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { Plug, Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useAbility } from '@/hooks/use-ability'
import { aiToolsQuery, saveAiTool } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'
import { bodyOf, EXAMPLES, ToolDialog, type ToolDraft } from './tool-dialog'

export function SettingsAiTools() {
  const { data: tools = [], isPending } = useQuery(aiToolsQuery)
  const canEdit = useAbility().can('update', 'Workspace')
  const [editing, setEditing] = useState<AiTool | ToolDraft | null>(null)

  return (
    <ContentSection
      title="AI tools"
      desc="Connect your own systems, like courier tracking, stock or bookings. The AI calls them when a customer’s question fits, and answers from what they return."
      action={
        canEdit && (
          <Button onClick={() => setEditing(EXAMPLES[0].draft)} className="max-md:h-10">
            <Plus data-icon="inline-start" />
            New tool
          </Button>
        )
      }
    >
      {isPending && <Skeleton className="h-32" />}
      {tools.length > 0 && (
        <SettingsBox>
          {tools.map((t) => (
            <ToolRow key={t.id} tool={t} canEdit={canEdit} onEdit={() => setEditing(t)} />
          ))}
        </SettingsBox>
      )}
      {!isPending && canEdit && (
        <section className="flex flex-col gap-2.5">
          <h3 className="text-[13px] font-semibold text-foreground">
            {tools.length ? 'Start from an example' : 'Examples'}
          </h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {EXAMPLES.map((e) => (
              <button
                key={e.draft.name}
                type="button"
                onClick={() => setEditing(e.draft)}
                className="flex flex-col gap-1 rounded-xl border border-dashed px-3.5 py-3 text-start transition-colors hover:bg-accent"
              >
                <span className="flex items-center gap-1.5 font-medium text-foreground">
                  <Plus className="size-3.5 text-muted-foreground" />
                  {e.draft.name}
                  {e.draft.kind === 'action' && (
                    <span className="rounded-full bg-warning/15 px-1.5 text-[10px] font-medium text-warning-foreground">
                      action
                    </span>
                  )}
                </span>
                <span className="line-clamp-2 text-xs text-muted-foreground">{e.hint}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <p className="text-xs text-muted-foreground">
        Only public https addresses are called, keys stay on your server, and “action” tools need the customer’s clear
        yes first. Test a tool with “Try it” on the Train page: lookups run for real, actions are only described.
      </p>
      <ToolDialog value={editing} onClose={() => setEditing(null)} />
    </ContentSection>
  )
}

function ToolRow({ tool, canEdit, onEdit }: { tool: AiTool; canEdit: boolean; onEdit: () => void }) {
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
        <Plug className="size-4" />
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
            {tool.kind}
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
