import { type AiRouting, type AiSettings, type AiThinking, THINKING_PROVIDERS } from '@harbor/shared'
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

const THINKING_CHOICES: { id: AiThinking; label: string }[] = [
  { id: 'low', label: 'Low · good answers, cheaper' },
  { id: 'high', label: 'High · smarter, costs more' },
  { id: 'off', label: 'Off · cheapest, more mistakes' },
]

/** Whether the thinking choice reaches this provider's models. */
export const canSetThinking = (provider: string | null) => Boolean(provider && THINKING_PROVIDERS.includes(provider))

/** How much the model thinks before it answers. Shown disabled where the provider doesn't let it be set. */
export function ThinkingPick({
  id,
  value,
  onChange,
  disabled,
  supported,
}: {
  id: string
  value: AiThinking
  onChange: (thinking: AiThinking) => void
  disabled?: boolean
  supported: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Select value={value} onValueChange={(v) => onChange(v as AiThinking)} disabled={disabled || !supported}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {THINKING_CHOICES.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!supported && <span className="text-sm text-muted-foreground">Can’t be set for this provider</span>}
    </div>
  )
}

/** Speed (on OpenRouter) and thinking for the writing model with a key per job. Saves on change. */
export function ModelTuning({ settings, canEdit }: { settings: AiSettings; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (body: { routing?: AiRouting; thinking?: AiThinking }) => updateAiSettings(body),
    onSuccess: (next) => {
      queryClient.setQueryData(aiSettingsQuery.queryKey, next)
      toast.success('Saved')
    },
    onError: (err) => toast.error(err.message),
  })
  const disabled = !canEdit || save.isPending
  return (
    <div className="grid gap-x-4 gap-y-3 rounded-xl border px-4 py-3 sm:grid-cols-[7rem_1fr] sm:items-center">
      {settings.provider === 'openrouter' && (
        <>
          <label htmlFor="ai-routing" className="text-sm font-medium">
            Speed
          </label>
          <RoutingPick
            id="ai-routing"
            value={settings.routing}
            onChange={(routing) => save.mutate({ routing })}
            disabled={disabled}
          />
        </>
      )}
      <label htmlFor="ai-thinking" className="text-sm font-medium">
        Thinking
      </label>
      <ThinkingPick
        id="ai-thinking"
        value={settings.thinking}
        onChange={(thinking) => save.mutate({ thinking })}
        disabled={disabled}
        supported={canSetThinking(settings.provider)}
      />
    </div>
  )
}
