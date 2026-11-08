import type { AiRouting, AiSettings } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { aiSettingsQuery, updateAiSettings } from '@/lib/api'

const CHOICES: { id: AiRouting; label: string }[] = [
  { id: 'balanced', label: 'Balanced · good price and speed' },
  { id: 'cheapest', label: 'Cheapest · can be slower' },
  { id: 'fastest', label: 'Fastest · costs more' },
]

/** On OpenRouter: which company runs the model, by price or speed. */
export function RoutingPick({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string
  value: AiRouting
  onChange: (routing: AiRouting) => void
  disabled?: boolean
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as AiRouting)} disabled={disabled}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {CHOICES.map((c) => (
          <SelectItem key={c.id} value={c.id}>
            {c.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** The same choice on its own, for a writing model on OpenRouter with a key per job. Saves on change. */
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
    <div className="grid gap-x-4 gap-y-2 rounded-xl border px-4 py-3 sm:grid-cols-[7rem_1fr] sm:items-center">
      <label htmlFor="ai-routing" className="text-sm font-medium">
        Speed
      </label>
      <RoutingPick
        id="ai-routing"
        value={settings.routing}
        onChange={(r) => save.mutate(r)}
        disabled={!canEdit || save.isPending}
      />
    </div>
  )
}
