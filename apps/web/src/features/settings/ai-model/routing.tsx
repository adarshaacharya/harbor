import type { AiRouting, AiSettings } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { aiSettingsQuery, updateAiSettings } from '@/lib/api'

const CHOICES: { id: AiRouting; label: string; note: string }[] = [
  { id: 'balanced', label: 'Balanced', note: 'Good price and speed' },
  { id: 'cheapest', label: 'Cheapest', note: 'Lowest cost; can be slower' },
  { id: 'fastest', label: 'Fastest', note: 'Quickest replies; costs more' },
]

/** On OpenRouter: which company runs the model, by price or speed. Saves on change. */
export function RoutingChoice({ settings, canEdit }: { settings: AiSettings; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (routing: AiRouting) => updateAiSettings({ routing }),
    onSuccess: (next) => {
      queryClient.setQueryData(aiSettingsQuery.queryKey, next)
      toast.success('Saved')
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border px-4 py-3">
      <span className="flex min-w-0 flex-col">
        <label htmlFor="ai-routing" className="text-sm font-medium text-foreground">
          Speed and price
        </label>
        <span className="text-sm text-muted-foreground">{CHOICES.find((c) => c.id === settings.routing)?.note}</span>
      </span>
      <Select
        value={settings.routing}
        onValueChange={(v) => save.mutate(v as AiRouting)}
        disabled={!canEdit || save.isPending}
      >
        <SelectTrigger id="ai-routing" className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          {CHOICES.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
