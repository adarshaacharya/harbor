import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Switch } from '@/components/ui/switch'
import { useAbility } from '@/hooks/use-ability'
import { askRatingQuery, saveAskRating } from '@/lib/api'

/** Whether customers are asked "Was this helpful?" once a chat the AI handled alone goes quiet. */
export function AskRating() {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data } = useQuery(askRatingQuery)
  const save = useMutation({
    mutationFn: (ask: boolean) => saveAskRating(ask),
    onSuccess: (r) => queryClient.setQueryData(askRatingQuery.queryKey, r),
    onError: (err) => toast.error(err.message),
  })
  if (!data) return null
  return (
    <div className="flex items-center gap-3 rounded-[10px] border px-4 py-3">
      <span className="flex flex-1 flex-col">
        <span className="font-medium text-foreground">Ask “Was this helpful?”</span>
        <span className="text-xs text-muted-foreground">Once, when a chat the AI handled alone goes quiet.</span>
      </span>
      <Switch
        checked={save.isPending ? Boolean(save.variables) : data.ask}
        disabled={!canEdit || save.isPending}
        onCheckedChange={(v) => save.mutate(v)}
        aria-label="Ask Was this helpful"
      />
    </div>
  )
}
